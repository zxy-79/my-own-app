import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { clearAll } from "../../src/mobile/db";
import {
  addManualEntry,
  addPlan,
  exportDay,
  finishTimer,
  hasUnexported,
  listEntries,
  listPlans,
  markExported,
  startTimer,
  togglePlan,
  updateEntry,
  updatePlan,
} from "../../src/mobile/store";
import { localDate, resolveRange } from "../../src/mobile/model";

const today = localDate();

beforeEach(async () => {
  await clearAll();
});

describe("手机端本地存储", () => {
  it("按优先级和时间排序，完成的沉底", async () => {
    await addPlan({ title: "低-11点", start_time: "11:00", priority: "low" }, today);
    await addPlan({ title: "高-16点", start_time: "16:00", priority: "high" }, today);
    await addPlan({ title: "普通-09点", start_time: "09:00", priority: "medium" }, today);
    await addPlan({ title: "高-08点", start_time: "08:00", priority: "high" }, today);

    const plans = await listPlans(today);
    expect(plans.map((plan) => plan.title)).toEqual(["高-08点", "高-16点", "普通-09点", "低-11点"]);

    await togglePlan(plans[0].id);
    expect((await listPlans(today)).at(-1)?.title).toBe("高-08点");
  });

  it("计时结束后写入时长并把计划标记完成", async () => {
    const plan = await addPlan({ title: "写周报", start_time: "09:00" }, today);
    const entry = await startTimer({ title: plan.title, source: "plan", ref_id: plan.id });
    expect(entry.ended_at).toBeNull();
    expect((await listPlans(today))[0].status).toBe("doing");

    await new Promise((resolve) => setTimeout(resolve, 1100));
    await finishTimer("stop");

    const entries = await listEntries(today);
    expect(entries).toHaveLength(1);
    expect(entries[0].minutes).toBeGreaterThanOrEqual(1);
    expect(entries[0].ended_at).toBeTruthy();
    expect((await listPlans(today))[0].status).toBe("done");
  });

  it("暂停只结束这一段，计划回到待办", async () => {
    const plan = await addPlan({ title: "读文档" }, today);
    await startTimer({ title: plan.title, source: "plan", ref_id: plan.id });
    await finishTimer("pause");
    expect((await listPlans(today))[0].status).toBe("todo");
    expect((await listEntries(today))[0].ended_at).toBeTruthy();
  });

  it("手动补记按起止时间算时长，编辑后重算", async () => {
    const entry = await addManualEntry(today, { title: "整理资料", start: "09:10", end: "09:55" });
    expect(entry.minutes).toBe(45);

    await updateEntry(entry.id, { title: "整理资料（改）", start: "23:30", end: "00:20" });
    const [updated] = await listEntries(today);
    expect(updated.title).toBe("整理资料（改）");
    expect(updated.minutes).toBe(50);
    expect(updated.crosses_midnight).toBe(1);
  });

  it("编辑计划：改时间与优先级；清空时间按当前时刻补上", async () => {
    const plan = await addPlan({ title: "写周报", start_time: "09:00" }, today);
    await updatePlan(plan.id, { title: "写周报（改）", start: "10:30", priority: "high" });
    let [row] = await listPlans(today);
    expect(row.title).toBe("写周报（改）");
    expect(row.start_time).toBe("10:30");
    expect(row.priority).toBe("high");

    await updatePlan(plan.id, { title: row.title, start: "", priority: row.priority });
    [row] = await listPlans(today);
    expect(row.start_time).toMatch(/^\d{2}:\d{2}$/);
  });

  it("导出包含当天全部记录，导出后不再提示未导出", async () => {
    await addPlan({ title: "写周报" }, today);
    await addManualEntry(today, { title: "整理", start: "09:00", end: "09:30" });

    const pendingBefore = await hasUnexported(today);
    expect(pendingBefore.pending).toBeGreaterThan(0);

    const exported = await exportDay(today);
    const payload = JSON.parse(exported.json);
    expect(exported.filename).toBe(`muzi-${today}.json`);
    expect(payload.plans).toHaveLength(1);
    expect(payload.entries).toHaveLength(1);
    expect(payload.date).toBe(today);

    await markExported(new Date().toISOString());
    const pendingAfter = await hasUnexported(today);
    expect(pendingAfter.pending).toBe(0);
  });

  it("跨天折算：结束早于开始算到第二天", () => {
    expect(resolveRange("2026-12-03", "23:30", "00:20")).toMatchObject({ minutes: 50, crossesMidnight: true });
    expect(resolveRange("2026-12-03", "09:00", "10:30")).toMatchObject({ minutes: 90, crossesMidnight: false });
  });
});
