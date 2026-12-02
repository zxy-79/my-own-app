// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../server/app.js";
import { makeTestDirectory, removeTestDirectory } from "../helpers.js";
import type { FastifyInstance } from "fastify";

let directory = "";
let app: FastifyInstance;

beforeEach(async () => {
  directory = makeTestDirectory("day-flow");
  app = await buildApp({ dataDir: directory, autoBackup: false });
});
afterEach(async () => {
  await app.close();
  removeTestDirectory(directory);
});

async function create(collection: string, payload: Record<string, any>) {
  const response = await app.inject({ method: "POST", url: `/api/collections/${collection}`, payload });
  expect(response.statusCode).toBe(201);
  return response.json().data;
}

async function state() {
  return (await app.inject({ method: "GET", url: "/api/state" })).json().data;
}

describe("day flow timer", () => {
  it("records a game session and moves the game through its states", async () => {
    const game = await create("entertainmentItems", { name: "原神", activity_type: "game", status: "wishlist" });

    const started = await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "原神", source: "entertainment", ref_type: "entertainment_item", ref_id: game.id } });
    expect(started.statusCode).toBe(201);
    let data = await state();
    expect(data.entertainmentItems.find((item: any) => item.id === game.id).status).toBe("playing");
    expect(data.timeEntries.filter((entry: any) => !entry.ended_at)).toHaveLength(1);

    await app.inject({ method: "POST", url: "/api/timer/finish", payload: { mode: "pause" } });
    data = await state();
    expect(data.entertainmentItems.find((item: any) => item.id === game.id).status).toBe("paused");
    expect(data.timeEntries[0].ended_at).toBeTruthy();

    await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "原神", source: "entertainment", ref_type: "entertainment_item", ref_id: game.id } });
    await app.inject({ method: "POST", url: "/api/timer/finish", payload: { mode: "stop" } });
    data = await state();
    expect(data.entertainmentItems.find((item: any) => item.id === game.id).status).toBe("completed");
    expect(data.timeEntries).toHaveLength(2);
  });

  it("adds the studied minutes to the study log when the timer stops", async () => {
    const log = await create("studyLogs", { subject: "数据结构", log_date: "2026-08-02", minutes: 30 });
    await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "学习 · 数据结构", source: "study", ref_type: "study_log", ref_id: log.id } });
    await app.inject({ method: "POST", url: "/api/timer/finish", payload: { mode: "stop" } });
    const data = await state();
    expect(Number(data.studyLogs[0].minutes)).toBeGreaterThanOrEqual(31);
    expect(data.timeEntries[0]).toMatchObject({ source: "study", ref_id: log.id });
  });

  it("refuses a second timer and marks the plan item done when its timer stops", async () => {
    const plan = await create("planItems", { title: "整理笔记", plan_date: "2026-08-02" });
    const other = await create("planItems", { title: "写周报", plan_date: "2026-08-02" });

    await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "整理笔记", source: "plan", ref_type: "plan_item", ref_id: plan.id } });
    let data = await state();
    expect(data.planItems.find((item: any) => item.id === plan.id).status).toBe("doing");

    const conflict = await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "写周报", source: "plan", ref_type: "plan_item", ref_id: other.id } });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("TIMER_ACTIVE");

    await app.inject({ method: "POST", url: "/api/timer/finish", payload: { mode: "stop" } });
    data = await state();
    expect(data.planItems.find((item: any) => item.id === plan.id).status).toBe("done");
    expect(data.planItems.find((item: any) => item.id === other.id).status).toBe("todo");
  });

  it("keeps the plan item pending after pausing, then completes on stop", async () => {
    const plan = await create("planItems", { title: "写周报", plan_date: "2026-08-02", start_time: "09:00" });
    await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "写周报", source: "plan", ref_type: "plan_item", ref_id: plan.id } });
    await app.inject({ method: "POST", url: "/api/timer/finish", payload: { mode: "pause" } });

    let data = await state();
    expect(data.planItems.find((item: any) => item.id === plan.id).status).toBe("todo");
    expect(data.timeEntries[0].ended_at).toBeTruthy();

    await app.inject({ method: "POST", url: "/api/timer/start", payload: { title: "写周报", source: "plan", ref_type: "plan_item", ref_id: plan.id } });
    await app.inject({ method: "POST", url: "/api/timer/finish", payload: { mode: "stop" } });
    data = await state();
    expect(data.planItems.find((item: any) => item.id === plan.id).status).toBe("done");
    expect(data.timeEntries).toHaveLength(2);
  });

  it("packs a day into a summary that can be read back", async () => {
    const plan = await create("planItems", { title: "整理笔记", plan_date: "2026-08-02" });
    await create("timeEntries", {
      entry_date: "2026-08-02",
      title: "手动整理",
      source: "manual",
      started_at: "2026-08-02T01:00:00.000Z",
      ended_at: "2026-08-02T01:40:00.000Z",
      minutes: 40,
    });
    await app.inject({ method: "POST", url: `/api/plan-items/${plan.id}/complete` });

    const packed = await app.inject({ method: "POST", url: "/api/day-summaries/2026-08-02" });
    expect(packed.statusCode).toBe(200);
    expect(packed.json().data).toMatchObject({ summary_date: "2026-08-02", segments: 1, minutes: 40, planned: 1, completed: 1 });

    const again = await app.inject({ method: "POST", url: "/api/day-summaries/2026-08-02" });
    expect(again.json().data.id).toBe(packed.json().data.id);
    expect(JSON.parse(again.json().data.payload).segments[0].title).toBe("手动整理");
  });
});
