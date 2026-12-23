import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import compress from "@fastify/compress";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getAppPaths, type AppPaths } from "./config.js";
import { DatabaseManager } from "./database.js";
import { AppStore, NotFoundError, ValidationError } from "./store.js";
import { BackupManager } from "./backup.js";
import { buildDashboard } from "./dashboard.js";
import { FinanceService } from "./finance.js";
import { collectionDefinitions, isCollectionName, isFinanceCollection, sourceCollectionByType, type CollectionName } from "./collections.js";
import { openPathCommand } from "./platform.js";
import { registerAuth } from "./auth.js";

const bodySchema = z.record(z.string(), z.unknown());

export type BuildAppOptions = {
  dataDir?: string;
  logger?: boolean;
  serveStatic?: boolean;
  autoBackup?: boolean;
  requestShutdown?: (reason: "user-exit") => void;
};

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const paths = getAppPaths(options.dataDir);
  const manager = new DatabaseManager(paths);
  const store = new AppStore(manager);
  const backups = new BackupManager(manager, store, paths);
  const finance = new FinanceService(store);
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 2 * 1024 * 1024 });

  // 响应压缩必须最先注册：注册之前定义的路由不会压缩
  await app.register(compress, {
    global: true,
    threshold: 1024,
    encodings: ["br", "gzip", "deflate"],
  });

  // ---- 求职投递：标题合成 + 面试事项同步 ----
  const withApplicationTitle = (input: Record<string, any>, existing: Record<string, any> = {}): Record<string, any> => {
    if (input.company === undefined && input.position === undefined) return input;
    const merged = { ...existing, ...input };
    return { ...input, title: [merged.company, merged.position].filter(Boolean).join(" · ") };
  };

  const linkedInterviewPlans = (applicationId: string) =>
    store.list("planItems").filter((item) => item.source_entity_type === "application" && item.source_entity_id === applicationId);

  // 填了面试时间就自动在当天今日计划里放一条面试事项；清空时间则收回那条还没做完的事项。
  const syncInterviewPlan = (application: Record<string, any>) => {
    const linked = linkedInterviewPlans(application.id)[0];
    if (!application.interview_at) {
      if (linked && linked.status !== "done") store.softDelete("planItems", linked.id);
      return;
    }
    const planDate = String(application.interview_at).slice(0, 10);
    const startTime = String(application.interview_at).slice(11, 16) || null;
    const title = `面试 · ${application.title || application.company}`;
    if (linked) {
      store.update("planItems", linked.id, { title, plan_date: planDate, start_time: startTime });
      return;
    }
    store.create("planItems", {
      title,
      plan_date: planDate,
      start_time: startTime,
      priority: "high",
      source_module: "applications",
      source_entity_type: "application",
      source_entity_id: application.id,
      complete_source: 1,
      notes: application.company,
    });
  };

  const safeSource = (collection: CollectionName, id: string) => {
    try {
      return store.get(collection, id);
    } catch {
      return null;
    }
  };

  // 计划事项勾完或撤回时，把状态同步给来源模块。
  const syncSource = (item: Record<string, any>, mode: "complete" | "reopen") => {
    if (!item.complete_source || !item.source_entity_type || !item.source_entity_id) return;
    const collection = sourceCollectionByType[item.source_entity_type];
    if (!collection) return;
    const source = safeSource(collection, item.source_entity_id);
    if (!source) return;
    if (collection === "applications") {
      if (mode === "complete" && ["applied", "scheduled"].includes(source.status)) {
        store.update(collection, source.id, { status: "first_round" });
      } else if (mode === "reopen" && source.status === "first_round") {
        store.update(collection, source.id, { status: "scheduled" });
      }
      return;
    }
    if (collection === "studyPoints") {
      if (mode === "complete" && source.mastery === "none") store.update(collection, source.id, { mastery: "know" });
      else if (mode === "reopen" && source.mastery === "know") store.update(collection, source.id, { mastery: "none" });
      return;
    }
    const definition = collectionDefinitions[collection];
    if (!definition.fields.includes("status" as never)) return;
    if (mode === "complete") {
      store.update(collection, source.id, { status: collection === "workouts" ? "completed" : "done" });
    } else {
      store.update(collection, source.id, { status: collection === "workouts" ? "planned" : "todo" });
    }
  };

  // 只接受同源、本机或显式放行的来源，挡住别的站点发起的写请求。
  // 部署到云端时页面与接口同域，同源判断即可覆盖；反代域名不同源时用 MUZI_ALLOWED_ORIGINS 指定。
  const extraOrigins = new Set(
    String(process.env.MUZI_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim().replace(/\/$/, ""))
      .filter(Boolean),
  );
  app.addHook("onRequest", async (request, reply) => {
    if (!["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) return;
    const origin = request.headers.origin;
    if (!origin) return;
    const normalized = origin.replace(/\/$/, "");
    if (extraOrigins.has(normalized)) return;
    try {
      const parsed = new URL(normalized);
      if (parsed.host === request.headers.host) return;
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") return;
    } catch {
      /* 解析失败按无效来源处理 */
    }
    return reply.code(403).send({ error: { code: "INVALID_ORIGIN", message: "请求来源无效" } });
  });

  app.setErrorHandler((error, _request, reply) => {
    const appError = error as Error & { statusCode?: number; issues?: Array<{ message?: string }> };
    // zod 的校验失败按 400 处理，并把第一条提示原样回给界面
    const isZod = appError.name === "ZodError" || Array.isArray(appError.issues);
    const statusCode = isZod
      ? 400
      : error instanceof ValidationError || error instanceof NotFoundError
        ? error.statusCode
        : appError.statusCode && Number(appError.statusCode) < 500
          ? Number(appError.statusCode)
          : 500;
    const message = isZod
      ? appError.issues?.[0]?.message ?? "请求内容不合法"
      : statusCode >= 500
        ? `操作失败：${appError.message}`
        : appError.message;
    reply.code(statusCode).send({ error: { code: isZod ? "INVALID_BODY" : appError.name || "APP_ERROR", message } });
  });

  registerAuth(app, store);

  app.get("/api/health", async () => ({
    data: {
      application: "muzi-workspace",
      buildId: process.env.MUZI_BUILD_ID ?? "development",
      instanceId: process.env.MUZI_INSTANCE_ID ?? null,
      status: "ok",
      database: manager.integrityCheck(),
      schemaVersion: latestSchemaVersion(manager),
      now: new Date().toISOString(),
    },
  }));

  app.get("/api/state", async () => ({ data: store.state() }));

  app.get("/api/dashboard", async (request) => {
    const query = request.query as { date?: string };
    const date = query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : localDate();
    return { data: buildDashboard(store, date) };
  });

  app.get("/api/search", async (request) => {
    const query = request.query as { q?: string };
    return { data: store.search(query.q ?? "") };
  });

  app.get("/api/collections/:collection", async (request) => {
    const { collection } = request.params as { collection: string };
    assertCollection(collection);
    const query = request.query as { includeDeleted?: string };
    return { data: store.list(collection, query.includeDeleted === "true") };
  });

  app.post("/api/collections/:collection", async (request, reply) => {
    const { collection } = request.params as { collection: string };
    assertCollection(collection);
    assertNotFinanceCollection(collection);
    const input = bodySchema.parse(request.body ?? {});
    const entity = store.create(collection, collection === "applications" ? withApplicationTitle(input) : input);
    if (collection === "applications") syncInterviewPlan(entity);
    return reply.code(201).send({ data: entity });
  });

  app.patch("/api/collections/:collection/:id", async (request) => {
    const { collection, id } = request.params as { collection: string; id: string };
    assertCollection(collection);
    assertNotFinanceCollection(collection);
    const input = bodySchema.parse(request.body ?? {});
    const entity = store.update(
      collection,
      id,
      collection === "applications" ? withApplicationTitle(input, store.get(collection, id, true)) : input,
    );
    if (collection === "applications") syncInterviewPlan(entity);
    return { data: entity };
  });

  app.delete("/api/collections/:collection/:id", async (request) => {
    const { collection, id } = request.params as { collection: string; id: string };
    assertCollection(collection);
    assertNotFinanceCollection(collection);
    const deleted = store.softDelete(collection, id);
    // 删除投递时连同它挂在今日计划里的面试事项一起收进回收站，避免留下没有来源的孤儿。
    if (collection === "applications") {
      for (const item of linkedInterviewPlans(id)) store.softDelete("planItems", item.id);
    }
    // 学习记录下的知识点跟随记录一起进回收站。
    if (collection === "studyLogs") {
      for (const point of store.list("studyPoints").filter((row) => row.log_id === id)) store.softDelete("studyPoints", point.id);
    }
    return { data: deleted };
  });

  app.post("/api/collections/:collection/:id/restore", async (request) => {
    const { collection, id } = request.params as { collection: string; id: string };
    assertCollection(collection);
    return { data: store.restore(collection, id) };
  });

  app.delete("/api/collections/:collection/:id/permanent", async (request, reply) => {
    const { collection, id } = request.params as { collection: string; id: string };
    assertCollection(collection);
    store.permanentDelete(collection, id);
    return reply.code(204).send();
  });

  // ---- 财务：账户、流水、外债 ----
  app.get("/api/finance/bootstrap", async () => ({ data: finance.bootstrap() }));
  app.get("/api/finance/months/:month", async (request) => {
    const { month } = request.params as { month: string };
    return { data: finance.month(month) };
  });

  app.post("/api/finance/transactions", async (request, reply) => {
    const input = bodySchema.parse(request.body ?? {});
    return reply.code(201).send({ data: finance.createTransaction(input) });
  });
  app.patch("/api/finance/transactions/:id", async (request) => {
    const { id } = request.params as { id: string };
    const input = bodySchema.parse(request.body ?? {});
    return { data: finance.updateTransaction(id, input) };
  });
  app.delete("/api/finance/transactions/:id", async (request) => {
    const { id } = request.params as { id: string };
    return { data: finance.deleteTransaction(id) };
  });

  app.post("/api/finance/accounts", async (request, reply) => {
    const input = bodySchema.parse(request.body ?? {});
    return reply.code(201).send({ data: finance.createAccount(input) });
  });
  app.patch("/api/finance/accounts/:id", async (request) => {
    const { id } = request.params as { id: string };
    const input = bodySchema.parse(request.body ?? {});
    return { data: finance.updateAccount(id, input) };
  });
  app.delete("/api/finance/accounts/:id", async (request) => {
    const { id } = request.params as { id: string };
    return { data: finance.deleteAccount(id) };
  });

  app.post("/api/finance/debts", async (request, reply) => {
    const input = bodySchema.parse(request.body ?? {});
    return reply.code(201).send({ data: finance.createDebt(input) });
  });
  app.patch("/api/finance/debts/:id", async (request) => {
    const { id } = request.params as { id: string };
    const input = bodySchema.parse(request.body ?? {});
    return { data: finance.updateDebt(id, input) };
  });
  app.delete("/api/finance/debts/:id", async (request) => {
    const { id } = request.params as { id: string };
    return { data: finance.deleteDebt(id) };
  });
  app.post("/api/finance/debts/:id/payments", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = bodySchema.parse(request.body ?? {});
    return reply.code(201).send({ data: finance.addPayment(id, input) });
  });
  app.delete("/api/finance/debt-payments/:id", async (request) => {
    const { id } = request.params as { id: string };
    return { data: finance.deletePayment(id) };
  });

  // 完成计划时顺手写一条“零时长”的今日进度：过期事项补完也能在今日进程里看到
  const recordCompletionEntry = (item: Record<string, any>, completedAt: string) => {
    // 记在「完成的那天」，过期事项补完也出现在今天的今日进度里
    const entryDate = completedAt.slice(0, 10);
    const existing = store.list("timeEntries").find((entry) => entry.ref_id === item.id && entry.entry_date === entryDate);
    if (existing) return;
    store.create("timeEntries", {
      entry_date: entryDate,
      title: item.title,
      source: "plan",
      ref_type: "plan_item",
      ref_id: item.id,
      started_at: completedAt,
      ended_at: completedAt,
      minutes: 0,
      crosses_midnight: 0,
      notes: "完成记录（未单独计时）",
    });
  };

  app.post("/api/plan-items/:id/complete", async (request) => {
    const { id } = request.params as { id: string };
    const item = store.get("planItems", id);
    const now = new Date().toISOString();
    const updated = store.update("planItems", id, { status: "done", completed_at: now });
    syncSource(item, "complete");
    recordCompletionEntry(item, now);
    return { data: updated };
  });

  // 误触完成时回到未完成状态：与 complete 对称，来源事项一并回到它的初始状态，
  // 避免计划显示“待办”而来源模块仍停在“已完成”。
  app.post("/api/plan-items/:id/reopen", async (request) => {
    const { id } = request.params as { id: string };
    const item = store.get("planItems", id);
    const updated = store.update("planItems", id, { status: "todo", completed_at: null });
    for (const entry of store.list("timeEntries")) {
      if (entry.ref_id !== id || Number(entry.minutes) !== 0) continue;
      store.softDelete("timeEntries", entry.id);
    }
    syncSource(item, "reopen");
    return { data: updated };
  });

  app.post("/api/plan-items/:id/postpone", async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.body);
    return { data: store.update("planItems", id, { plan_date: body.date, status: "todo", completed_at: null }) };
  });

  // ---- 今日进程：跨模块计时器 + 当日打包 ----
  const activeTimeEntry = () => store.list("timeEntries").find((entry) => !entry.ended_at) ?? null;

  // 开始计时时把来源模块推进到"进行中"。
  const applyTimerStart = (source: string, refId: string, now: string) => {
    if (!refId) return;
    if (source === "plan") {
      const item = safeSource("planItems", refId);
      if (item && item.status !== "done") store.update("planItems", refId, { status: "doing" });
      return;
    }
    if (source === "fitness") {
      const workout = safeSource("workouts", refId);
      if (workout) store.update("workouts", refId, { status: "in_progress", started_at: workout.started_at ?? now });
      return;
    }
    if (source === "entertainment" && safeSource("entertainmentItems", refId)) {
      store.update("entertainmentItems", refId, { status: "playing" });
    }
  };

  // 暂停只结束这一段时间；结束才把来源模块收尾。
  const applyTimerFinish = (entry: Record<string, any>, mode: "pause" | "stop", minutes: number) => {
    const refId = String(entry.ref_id ?? "");
    if (!refId) return;
    if (entry.source === "fitness") {
      if (mode === "stop") store.update("workouts", refId, { status: "completed", completed_at: new Date().toISOString() });
      return;
    }
    if (entry.source === "study") {
      const log = safeSource("studyLogs", refId);
      if (log) store.update("studyLogs", refId, { minutes: Number(log.minutes || 0) + minutes });
      return;
    }
    if (entry.source === "entertainment") {
      if (!safeSource("entertainmentItems", refId)) return;
      if (mode === "pause") store.update("entertainmentItems", refId, { status: "paused" });
      else store.update("entertainmentItems", refId, { status: "completed", completed_date: localDate() });
      return;
    }
    if (entry.source === "plan") {
      const item = safeSource("planItems", refId);
      if (!item) return;
      if (mode === "pause") {
        // 暂停只是停下来，不该继续显示进行中；下次开始会重新算一段时间。
        if (item.status === "doing") store.update("planItems", refId, { status: "todo" });
        return;
      }
      store.update("planItems", refId, { status: "done", completed_at: new Date().toISOString() });
      syncSource(item, "complete");
    }
  };

  app.post("/api/timer/start", async (request, reply) => {
    const body = z.object({
      title: z.string().min(1),
      source: z.enum(["fitness", "study", "entertainment", "plan", "manual"]).default("manual"),
      ref_type: z.string().optional(),
      ref_id: z.string().optional(),
      notes: z.string().optional(),
    }).parse(request.body ?? {});
    const active = activeTimeEntry();
    if (active) {
      if (active.source === body.source && active.ref_id === (body.ref_id ?? "")) return { data: active };
      return reply.code(409).send({
        error: { code: "TIMER_ACTIVE", message: `「${active.title}」正在计时，先结束它再开始新的。` },
      });
    }
    const now = new Date().toISOString();
    const entry = store.create("timeEntries", {
      entry_date: localDate(),
      title: body.title,
      source: body.source,
      ref_type: body.ref_type ?? "",
      ref_id: body.ref_id ?? "",
      started_at: now,
      notes: body.notes ?? "",
    });
    applyTimerStart(body.source, body.ref_id ?? "", now);
    return reply.code(201).send({ data: entry });
  });

  app.post("/api/timer/finish", async (request) => {
    const body = z.object({ mode: z.enum(["pause", "stop"]).default("stop") }).parse(request.body ?? {});
    const active = activeTimeEntry();
    if (!active) throw new NotFoundError("当前没有正在计时的事项");
    const endedAt = new Date();
    const minutes = Math.max(1, Math.round((endedAt.getTime() - new Date(active.started_at).getTime()) / 60_000));
    const updated = store.update("timeEntries", active.id, {
      ended_at: endedAt.toISOString(),
      minutes,
      crosses_midnight: localDate(endedAt) !== active.entry_date ? 1 : 0,
    });
    applyTimerFinish(active, body.mode, minutes);
    return { data: updated };
  });

  // 手机端每晚导出的当天数据：按 id 合并进电脑的数据库，重复导入不会翻倍。
  app.post("/api/import/mobile", async (request) => {
    const body = z.object({
      version: z.number().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      exportedAt: z.string().optional(),
      plans: z.array(z.record(z.string(), z.unknown())).default([]),
      entries: z.array(z.record(z.string(), z.unknown())).default([]),
    }).parse(request.body ?? {});

    let plans = 0;
    for (const plan of body.plans) {
      const id = String(plan.id ?? "");
      if (!id) continue;
      store.upsert("planItems", {
        id,
        title: String(plan.title ?? ""),
        plan_date: String(plan.plan_date ?? body.date),
        start_time: plan.start_time ? String(plan.start_time) : null,
        priority: String(plan.priority ?? "medium"),
        status: String(plan.status ?? "todo"),
        completed_at: plan.completed_at ? String(plan.completed_at) : null,
        notes: plan.notes ? String(plan.notes) : "",
        created_at: plan.created_at,
        updated_at: plan.updated_at,
        deleted: plan.deleted ? 1 : 0,
      });
      plans += 1;
    }

    let entries = 0;
    for (const entry of body.entries) {
      const id = String(entry.id ?? "");
      if (!id) continue;
      store.upsert("timeEntries", {
        id,
        entry_date: String(entry.entry_date ?? body.date),
        title: String(entry.title ?? ""),
        source: String(entry.source ?? "manual"),
        ref_type: entry.ref_id ? "mobile" : "",
        ref_id: entry.ref_id ? String(entry.ref_id) : "",
        started_at: String(entry.started_at ?? ""),
        ended_at: entry.ended_at ? String(entry.ended_at) : null,
        minutes: entry.minutes === null || entry.minutes === undefined ? null : Number(entry.minutes),
        crosses_midnight: entry.crosses_midnight ? 1 : 0,
        notes: entry.notes ? String(entry.notes) : "",
        created_at: entry.created_at,
        updated_at: entry.updated_at,
        deleted: entry.deleted ? 1 : 0,
      });
      entries += 1;
    }

    return { data: { date: body.date, plans, entries } };
  });
  // 一天的小结：既给「打包」用，也给「查看」用（没打包过就按当前数据现算）
  const buildDaySummary = (date: string) => {
    const entries = store.list("timeEntries").filter((entry) => entry.entry_date === date);
    const plans = store.list("planItems").filter((item) => item.plan_date === date);
    const workouts = store.list("workouts").filter((item) => item.workout_date === date);
    const minutes = entries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);
    const payload = JSON.stringify({
      date,
      generatedAt: new Date().toISOString(),
      segments: entries.map((entry) => ({
        title: entry.title, source: entry.source, started_at: entry.started_at,
        ended_at: entry.ended_at, minutes: entry.minutes,
      })),
      plans: plans.map((item) => ({ title: item.title, status: item.status, start_time: item.start_time })),
      workouts: workouts.map((item) => ({ name: item.name, status: item.status })),
    });
    return {
      summary_date: date,
      payload,
      segments: entries.length,
      minutes,
      planned: plans.length,
      completed: plans.filter((item) => item.status === "done").length,
    };
  };

  // 自动生成每日小结：北京时间每天 1 点后，把「昨天」以及最近 7 天里缺的补上。
  // 判定依据是北京时间的日期，服务器本身跑在 UTC。
  const beijingDayString = (offsetDays: number) => {
    const shifted = new Date(Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000);
    return shifted.toISOString().slice(0, 10);
  };
  const ensureRecentDaySummaries = () => {
    const existing = new Set(store.list("daySummaries").map((item) => String(item.summary_date)));
    const finishedBefore = new Date(Date.now() + 8 * 3600 * 1000 - 3600 * 1000).toISOString().slice(0, 10);
    for (let offset = 1; offset <= 7; offset += 1) {
      const date = beijingDayString(offset);
      if (date > finishedBefore) continue; // 那一天还没过完 1 小时，先不生成
      if (existing.has(date)) continue;
      const built = buildDaySummary(date);
      // 没任何数据的空白日不生成，避免刷出一堆空小结
      const hasWorkout = store.list("workouts").some((item) => item.workout_date === date);
      const hasData = built.segments > 0 || built.planned > 0 || Number(built.minutes) > 0 || hasWorkout;
      if (!hasData) continue;
      store.create("daySummaries", built);
      existing.add(date);
    }
  };
  const summaryTimer = setInterval(() => {
    try { ensureRecentDaySummaries(); } catch { /* 生成失败不影响使用，下次再试 */ }
  }, 30 * 60 * 1000);
  summaryTimer.unref?.();
  setTimeout(() => {
    try { ensureRecentDaySummaries(); } catch { /* 启动补跑失败忽略 */ }
  }, 3000).unref?.();
  app.get("/api/day-summaries/:date", async (request) => {
    const { date } = request.params as { date: string };
    const existing = store.list("daySummaries").find((item) => item.summary_date === date);
    return { data: { ...(existing ?? buildDaySummary(date)), stored: Boolean(existing) } };
  });

  app.post("/api/day-summaries/:date", async (request) => {
    const { date } = request.params as { date: string };
    const input = buildDaySummary(date);
    const existing = store.list("daySummaries").find((item) => item.summary_date === date);
    const saved = existing ? store.update("daySummaries", existing.id, input) : store.create("daySummaries", input);
    return { data: { ...saved, stored: true } };
  });

  app.get("/api/daily-reviews/:date", async (request) => {
    const { date } = request.params as { date: string };
    return { data: store.getDailyReview(date) };
  });

  app.put("/api/daily-reviews/:date", async (request) => {
    const { date } = request.params as { date: string };
    const body = z.object({ content: z.string() }).parse(request.body);
    return { data: store.setDailyReview(date, body.content) };
  });

  app.post("/api/quick-memos/:id/convert", async (request) => {
    const { id } = request.params as { id: string };
    const memo = store.get("quickMemos", id);
    const body = z.object({ collection: z.string(), fields: z.record(z.string(), z.unknown()).default({}) }).parse(request.body);
    assertCollection(body.collection);
    const titleField = collectionDefinitions[body.collection].title;
    const converted = store.create(body.collection, {
      ...body.fields,
      [titleField]: body.fields[titleField] ?? memo.content,
    });
    store.update("quickMemos", id, { converted_type: body.collection, converted_id: converted.id, archived_at: new Date().toISOString() });
    return { data: converted };
  });

  app.get("/api/settings", async () => ({ data: store.getSettings() }));
  app.put("/api/settings", async (request) => ({ data: store.setSettings(bodySchema.parse(request.body ?? {})) }));
  app.get("/api/trash", async () => ({ data: store.trash() }));

  // 一键清空回收站：把里面所有记录永久删除
  app.post("/api/trash/empty", async () => {
    const items = store.trash();
    for (const item of items) store.permanentDelete(String(item.collection) as CollectionName, String(item.entity_id));
    return { data: { removed: items.length } };
  });

  app.get("/api/system/status", async () => ({ data: systemStatus(paths, backups) }));
  app.get("/api/system/data-file", async () => ({ data: fileInfo(paths.dataFile) }));
  const saveDataFile = () => {
    manager.checkpoint();
    const database = manager.integrityCheck();
    if (database !== "ok") throw new Error("数据库完整性检查失败");
    return { savedAt: new Date().toISOString(), database, dataFile: paths.dataFile };
  };
  app.post("/api/system/save", async () => {
    return { data: saveDataFile() };
  });
  app.post("/api/system/save-and-exit", async (_request, reply) => {
    const saved = saveDataFile();
    if (options.requestShutdown) {
      reply.raw.once("finish", () => {
        const timer = setTimeout(() => options.requestShutdown?.("user-exit"), 50);
        timer.unref();
      });
    }
    return reply.send({ data: { ...saved, exiting: Boolean(options.requestShutdown) } });
  });
  app.post("/api/system/open-data-directory", async () => {
    openPath(paths.root);
    return { data: { opened: true, path: paths.root } };
  });
  app.post("/api/system/open-path", async (request) => {
    const body = z.object({ path: z.string().min(1) }).parse(request.body);
    if (!fs.existsSync(body.path)) throw new ValidationError("这个本地路径不存在");
    openPath(path.resolve(body.path));
    return { data: { opened: true } };
  });

  app.get("/api/backups", async () => ({ data: backups.list() }));
  app.post("/api/backups", async (request, reply) => {
    const body = z.object({ label: z.string().default(""), keep: z.boolean().default(false) }).parse(request.body ?? {});
    const backup = await backups.create("manual", body.label, body.keep);
    return reply.code(201).send({ data: backup });
  });
  app.patch("/api/backups/:id/metadata", async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ label: z.string().optional(), keep: z.boolean().optional() }).parse(request.body ?? {});
    return { data: backups.updateMetadata(id, body) };
  });
  app.post("/api/backups/:id/restore", async (request) => {
    const { id } = request.params as { id: string };
    await backups.restore(id);
    return { data: { restored: true } };
  });

  app.post("/api/export", async (_request, reply) => {
    const result = await backups.exportAll();
    return reply.code(201).send({ data: { ...result, downloadUrl: `/api/exports/${encodeURIComponent(result.filename)}` } });
  });
  app.get("/api/exports/:filename", async (request, reply) => {
    const { filename } = request.params as { filename: string };
    if (path.basename(filename) !== filename) throw new ValidationError("导出文件路径无效");
    const file = path.resolve(paths.exportsDir, filename);
    if (!file.startsWith(`${path.resolve(paths.exportsDir)}${path.sep}`) || !fs.existsSync(file)) throw new NotFoundError("没有找到导出文件");
    reply.header("Content-Disposition", `attachment; filename="${filename}"`);
    reply.type("application/zip");
    return reply.send(fs.createReadStream(file));
  });

  // 图片：前端压缩后以 dataURL 上传，这里落盘并提供读取（和数据库同一个数据目录，方便一起备份）
  const uploadsDir = path.join(paths.root, "uploads");
  const imageTypes: Record<string, string> = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };
  const detectImageType = (buffer: Buffer): string | null => {
    if (buffer.length < 12) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "png";
    if (buffer.subarray(0, 4).toString("ascii") === "GIF8") return "gif";
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
    return null;
  };

  app.post("/api/uploads", { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    const body = (request.body ?? {}) as { data?: string };
    const data = String(body.data ?? "");
    const base64 = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data;
    const buffer = Buffer.from(base64, "base64");
    if (!buffer.length) return reply.code(400).send({ error: { code: "EMPTY_UPLOAD", message: "没有收到图片内容" } });
    if (buffer.length > 5 * 1024 * 1024) {
      return reply.code(413).send({ error: { code: "IMAGE_TOO_LARGE", message: "图片超过 5MB，请压缩后再传" } });
    }
    const type = detectImageType(buffer);
    if (!type) {
      return reply.code(415).send({ error: { code: "UNSUPPORTED_IMAGE", message: "只支持 jpg / png / webp / gif 图片" } });
    }
    const now = new Date();
    const folder = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}`;
    const dir = path.join(uploadsDir, folder);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${randomUUID()}.${type}`;
    fs.writeFileSync(path.join(dir, name), buffer);
    return { data: { url: `/api/uploads/${folder}/${name}`, bytes: buffer.length } };
  });

  app.get("/api/uploads/*", async (request, reply) => {
    const wildcard = (request.params as Record<string, string>)["*"] ?? "";
    if (!wildcard || wildcard.includes("..")) {
      return reply.code(404).send({ error: { code: "NOT_FOUND", message: "图片不存在" } });
    }
    const file = path.join(uploadsDir, wildcard);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "图片不存在" } });
    const ext = path.extname(file).slice(1).toLowerCase();
    reply.header("content-type", imageTypes[ext] ?? "application/octet-stream");
    reply.header("cache-control", "private, max-age=31536000, immutable");
    return reply.send(fs.createReadStream(file));
  });
  if (options.serveStatic ?? process.env.NODE_ENV === "production") {
    const root = path.resolve("dist");
    await app.register(fastifyStatic, {
      root,
      wildcard: true,
      setHeaders: (response, filePath) => {
        response.setHeader(
          "Cache-Control",
          filePath.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
        );
      },
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith("/api/")) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "接口不存在" } });
      // 缺失的构建资源必须返回 404。若退回 index.html，浏览器会把 HTML
      // 当作 JavaScript/CSS 加载并得到一片白屏。
      if (request.url.startsWith("/assets/")) {
        return reply.code(404).send({ error: { code: "ASSET_NOT_FOUND", message: "页面资源不存在，请重新启动木子工作台" } });
      }
      return reply.header("Cache-Control", "no-cache").sendFile("index.html");
    });
  }

  app.addHook("onClose", async () => manager.close());

  if (options.autoBackup ?? process.env.NODE_ENV !== "test") {
    void backups.ensureDailyBackup().catch((error) => app.log.error(error, "自动备份失败"));
  }

  return app;
}

function assertCollection(value: string): asserts value is keyof typeof collectionDefinitions {
  if (!isCollectionName(value)) throw new NotFoundError("模块不存在");
}

/** 财务数据的写入统一走财务接口，保证转账、外债和账户余额的规则不被绕过。 */
function assertNotFinanceCollection(value: CollectionName): void {
  if (isFinanceCollection(value)) throw new ValidationError("财务记录请在财务页面里操作");
}

function latestSchemaVersion(manager: DatabaseManager): string | null {
  const row = manager.db.prepare("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1").get() as { version: string } | undefined;
  return row?.version ?? null;
}

function localDate(date = new Date()): string {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

function fileInfo(file: string): Record<string, any> {
  const stat = fs.statSync(file);
  let writable = true;
  try {
    fs.accessSync(file, fs.constants.W_OK);
  } catch {
    writable = false;
  }
  return { path: file, size: stat.size, modifiedAt: stat.mtime.toISOString(), writable };
}

function systemStatus(paths: AppPaths, backups: BackupManager): Record<string, any> {
  return {
    dataFile: fileInfo(paths.dataFile),
    dataDirectory: paths.root,
    backupsDirectory: paths.backupsDir,
    exportsDirectory: paths.exportsDir,
    latestBackup: backups.list()[0] ?? null,
    backupStatus: backups.getStatus(),
  };
}

function openPath(target: string): void {
  const { command, args } = openPathCommand(target);
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
}
