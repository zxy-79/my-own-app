// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../server/app.js";
import { makeTestDirectory, removeTestDirectory } from "../helpers.js";
import type { FastifyInstance } from "fastify";

let directory = "";
let app: FastifyInstance;

beforeEach(async () => {
  directory = makeTestDirectory("auth");
  app = await buildApp({ dataDir: directory, autoBackup: false });
});
afterEach(async () => {
  await app.close();
  removeTestDirectory(directory);
});

const cookieOf = (response: { headers: Record<string, unknown> }) => String(response.headers["set-cookie"] ?? "").split(";")[0];

describe("pin gate", () => {
  it("stays open until a pin is set", async () => {
    const status = await app.inject({ method: "GET", url: "/api/auth/status" });
    expect(status.json().data).toEqual({ pinSet: false, authenticated: true });
    expect((await app.inject({ method: "GET", url: "/api/state" })).statusCode).toBe(200);
  });

  it("locks the api after setup and unlocks with the right pin", async () => {
    const setup = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { pin: "2468" } });
    expect(setup.statusCode).toBe(200);
    const cookie = cookieOf(setup);
    expect(cookie.startsWith("muzi_session=")).toBe(true);

    const anonymous = await app.inject({ method: "GET", url: "/api/state" });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json().error.code).toBe("UNAUTHORIZED");

    // 健康检查始终开放，便于平台探活
    expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);

    const withCookie = await app.inject({ method: "GET", url: "/api/state", headers: { cookie } });
    expect(withCookie.statusCode).toBe(200);

    const wrong = await app.inject({ method: "POST", url: "/api/auth/login", payload: { pin: "1111" } });
    expect(wrong.statusCode).toBe(401);

    const right = await app.inject({ method: "POST", url: "/api/auth/login", payload: { pin: "2468" } });
    expect(right.statusCode).toBe(200);
    expect(cookieOf(right).startsWith("muzi_session=")).toBe(true);
  });

  it("refuses a second setup and rejects malformed pins", async () => {
    await app.inject({ method: "POST", url: "/api/auth/setup", payload: { pin: "2468" } });
    const again = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { pin: "1357" } });
    expect(again.statusCode).toBe(409);

    const bad = await app.inject({ method: "POST", url: "/api/auth/login", payload: { pin: "12" } });
    expect(bad.statusCode).toBe(400);
  });

  it("accepts same-origin writes and rejects foreign origins", async () => {
    const ok = await app.inject({
      method: "POST",
      url: "/api/timer/start",
      headers: { origin: "http://127.0.0.1:4317", host: "127.0.0.1:4317" },
      payload: { title: "测试", source: "manual" },
    });
    expect(ok.statusCode).toBe(201);

    const blocked = await app.inject({
      method: "POST",
      url: "/api/timer/start",
      headers: { origin: "https://evil.example.com", host: "127.0.0.1:4317" },
      payload: { title: "测试", source: "manual" },
    });
    expect(blocked.statusCode).toBe(403);
  });
});
