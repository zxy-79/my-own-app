// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../server/app.js";
import { makeTestDirectory, removeTestDirectory } from "../helpers.js";
import type { FastifyInstance } from "fastify";

let directory = "";
let app: FastifyInstance;

beforeEach(async () => {
  directory = makeTestDirectory("import");
  app = await buildApp({ dataDir: directory, autoBackup: false });
});
afterEach(async () => {
  await app.close();
  removeTestDirectory(directory);
});

const day = "2026-12-05";

function payload(overrides: Record<string, any> = {}) {
  return {
    version: 1,
    date: day,
    exportedAt: `${day}T21:30:00.000Z`,
    plans: [
      {
        id: "plan-1",
        title: "写周报",
        plan_date: day,
        start_time: "09:00",
        priority: "high",
        status: "done",
        completed_at: `${day}T01:00:00.000Z`,
        created_at: `${day}T00:30:00.000Z`,
        updated_at: `${day}T01:00:00.000Z`,
        deleted: 0,
      },
    ],
    entries: [
      {
        id: "entry-1",
        entry_date: day,
        title: "写周报",
        source: "plan",
        ref_id: "plan-1",
        started_at: `${day}T01:00:00.000Z`,
        ended_at: `${day}T01:45:00.000Z`,
        minutes: 45,
        crosses_midnight: 0,
        notes: "",
        created_at: `${day}T01:00:00.000Z`,
        updated_at: `${day}T01:45:00.000Z`,
        deleted: 0,
      },
    ],
    ...overrides,
  };
}

async function state() {
  return (await app.inject({ method: "GET", url: "/api/state" })).json().data;
}

describe("手机端数据导入", () => {
  it("导入后电脑端能看到计划与进度", async () => {
    const response = await app.inject({ method: "POST", url: "/api/import/mobile", payload: payload() });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ date: day, plans: 1, entries: 1 });

    const data = await state();
    expect(data.planItems).toHaveLength(1);
    expect(data.planItems[0]).toMatchObject({ id: "plan-1", title: "写周报", status: "done" });
    expect(data.timeEntries).toHaveLength(1);
    expect(data.timeEntries[0]).toMatchObject({ id: "entry-1", minutes: 45 });
  });

  it("同一份数据导入两次不会重复", async () => {
    await app.inject({ method: "POST", url: "/api/import/mobile", payload: payload() });
    await app.inject({ method: "POST", url: "/api/import/mobile", payload: payload() });
    const data = await state();
    expect(data.planItems).toHaveLength(1);
    expect(data.timeEntries).toHaveLength(1);
  });

  it("手机端改过的时间会覆盖电脑上的旧值", async () => {
    await app.inject({ method: "POST", url: "/api/import/mobile", payload: payload() });
    const next = payload();
    next.entries[0].minutes = 60;
    next.entries[0].ended_at = `${day}T02:00:00.000Z`;
    next.entries[0].updated_at = `${day}T02:00:00.000Z`;
    await app.inject({ method: "POST", url: "/api/import/mobile", payload: next });
    const data = await state();
    expect(data.timeEntries[0].minutes).toBe(60);
  });

  it("手机端删除的条目在电脑上也会消失", async () => {
    await app.inject({ method: "POST", url: "/api/import/mobile", payload: payload() });
    const next = payload();
    next.plans[0].deleted = 1;
    next.entries[0].deleted = 1;
    await app.inject({ method: "POST", url: "/api/import/mobile", payload: next });
    const data = await state();
    expect(data.planItems).toHaveLength(0);
    expect(data.timeEntries).toHaveLength(0);
  });

  it("电脑上同一天已有的数据不会被导入删除", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/collections/planItems",
      payload: { title: "电脑上建的", plan_date: day, priority: "medium" },
    });
    expect(created.statusCode).toBe(201);

    await app.inject({ method: "POST", url: "/api/import/mobile", payload: payload() });
    const data = await state();
    expect(data.planItems.map((item: any) => item.title).sort()).toEqual(["写周报", "电脑上建的"].sort());
  });
});
