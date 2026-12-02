// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../server/app.js";
import { makeTestDirectory, removeTestDirectory } from "../helpers.js";
import type { FastifyInstance } from "fastify";

let directory = "";
let app: FastifyInstance;

beforeEach(async () => {
  directory = makeTestDirectory("job-study");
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

describe("job applications and study tracking", () => {
  it("composes the application title and keeps one interview plan in sync", async () => {
    const application = await create("applications", { company: "字节跳动", position: "前端工程师", location: "北京", interview_at: "2026-08-05T14:00" });
    expect(application.title).toBe("字节跳动 · 前端工程师");

    let planItems = (await state()).planItems;
    expect(planItems).toHaveLength(1);
    expect(planItems[0]).toMatchObject({ plan_date: "2026-08-05", start_time: "14:00", source_entity_id: application.id });

    await app.inject({ method: "PATCH", url: `/api/collections/applications/${application.id}`, payload: { interview_at: "2026-08-06T09:30" } });
    planItems = (await state()).planItems;
    expect(planItems).toHaveLength(1);
    expect(planItems[0]).toMatchObject({ plan_date: "2026-08-06", start_time: "09:30" });

    await app.inject({ method: "DELETE", url: `/api/collections/applications/${application.id}` });
    expect((await state()).planItems).toHaveLength(0);
  });

  it("advances the application status when its interview plan is completed", async () => {
    const application = await create("applications", { company: "小红书", position: "产品经理", interview_at: "2026-08-05T10:00" });
    const planItems = (await state()).planItems;
    await app.inject({ method: "POST", url: `/api/plan-items/${planItems[0].id}/complete` });
    const applications = (await state()).applications;
    expect(applications.find((row: any) => row.id === application.id).status).toBe("first_round");
  });

  it("stores study points and raises mastery when the review plan is completed", async () => {
    const log = await create("studyLogs", { subject: "数据结构", log_date: "2026-08-02", minutes: 60 });
    const point = await create("studyPoints", { log_id: log.id, name: "迪杰斯特拉算法", mastery: "none", kind: "practice", scenario: "导航路径规划" });
    expect(point).toMatchObject({ mastery: "none", kind: "practice", scenario: "导航路径规划" });

    const plan = await create("planItems", {
      title: "复习 · 迪杰斯特拉算法",
      plan_date: "2026-08-02",
      source_module: "study",
      source_entity_type: "study_point",
      source_entity_id: point.id,
      complete_source: 1,
    });
    await app.inject({ method: "POST", url: `/api/plan-items/${plan.id}/complete` });
    expect((await state()).studyPoints[0].mastery).toBe("know");
  });

  it("moves a study log's points to the trash together with the log", async () => {
    const log = await create("studyLogs", { subject: "英语", log_date: "2026-08-02" });
    await create("studyPoints", { log_id: log.id, name: "虚拟语气", mastery: "need", kind: "theory" });
    await app.inject({ method: "DELETE", url: `/api/collections/studyLogs/${log.id}` });
    const after = await state();
    expect(after.studyLogs).toHaveLength(0);
    expect(after.studyPoints).toHaveLength(0);
    expect(after.trash.length).toBe(2);
  });
});
