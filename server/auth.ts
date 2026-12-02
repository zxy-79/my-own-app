import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppStore } from "./store.js";

const COOKIE_NAME = "muzi_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OPEN_PATHS = new Set(["/api/health"]);
const AUTH_PREFIX = "/api/auth/";

function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyPin(pin: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const derived = scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function signValue(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function issueSession(secret: string): string {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_TTL_MS })).toString("base64url");
  return `${payload}.${signValue(secret, payload)}`;
}

function readCookie(request: FastifyRequest, name: string): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

const pinSchema = z.object({ pin: z.string().regex(/^\d{4,8}$/, "口令要 4 到 8 位数字") });

export type AuthGuard = (request: FastifyRequest, reply: FastifyReply) => boolean;

/**
 * 口令登录：没设口令时整个接口是开放的（本机使用）；一旦设了口令，
 * 除健康检查和登录接口外都要带有效会话。
 */
export function registerAuth(app: FastifyInstance, store: AppStore) {
  const initialPin = process.env.MUZI_PIN?.trim();
  if (initialPin && /^\d{4,8}$/.test(initialPin) && !store.getSettings().authPinHash) {
    store.setSettings({ authPinHash: hashPin(initialPin) });
  }

  const settings = () => store.getSettings();
  const pinSet = () => Boolean(settings().authPinHash);
  const secret = (): string => {
    const current = settings().authSecret;
    if (typeof current === "string" && current) return current;
    const created = randomBytes(32).toString("hex");
    store.setSettings({ authSecret: created });
    return created;
  };
  const authenticated = (request: FastifyRequest): boolean => {
    const token = readCookie(request, COOKIE_NAME);
    if (!token) return false;
    const [payload, signature] = token.split(".");
    if (!payload || !signature) return false;
    const expected = signValue(secret(), payload);
    if (expected.length !== signature.length) return false;
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
      return typeof data.exp === "number" && data.exp > Date.now();
    } catch {
      return false;
    }
  };

  const writeCookie = (request: FastifyRequest, reply: FastifyReply, token: string) => {
    const secure = request.protocol === "https" || request.headers["x-forwarded-proto"] === "https";
    const parts = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ];
    if (secure) parts.push("Secure");
    reply.header("set-cookie", parts.join("; "));
  };

  app.get("/api/auth/status", async (request) => ({
    data: { pinSet: pinSet(), authenticated: !pinSet() || authenticated(request) },
  }));

  app.post("/api/auth/setup", async (request, reply) => {
    if (pinSet()) return reply.code(409).send({ error: { code: "PIN_EXISTS", message: "已经设置过口令了" } });
    const { pin } = pinSchema.parse(request.body ?? {});
    store.setSettings({ authPinHash: hashPin(pin) });
    writeCookie(request, reply, issueSession(secret()));
    return { data: { ok: true } };
  });

  app.post("/api/auth/login", async (request, reply) => {
    if (!pinSet()) return reply.code(400).send({ error: { code: "NO_PIN", message: "还没有设置口令" } });
    const { pin } = pinSchema.parse(request.body ?? {});
    if (!verifyPin(pin, String(settings().authPinHash))) {
      return reply.code(401).send({ error: { code: "BAD_PIN", message: "口令不对" } });
    }
    writeCookie(request, reply, issueSession(secret()));
    return { data: { ok: true } };
  });

  // 已登录的人可以改口令（设置页入口）
  app.post("/api/auth/change", async (request, reply) => {
    if (!authenticated(request)) {
      return reply.code(401).send({ error: { code: "UNAUTHORIZED", message: "请先登录再改口令" } });
    }
    const { pin } = pinSchema.parse(request.body ?? {});
    store.setSettings({ authPinHash: hashPin(pin) });
    writeCookie(request, reply, issueSession(secret()));
    return { data: { ok: true } };
  });
  app.post("/api/auth/logout", async (request, reply) => {
    const secure = request.protocol === "https" || request.headers["x-forwarded-proto"] === "https";
    reply.header("set-cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`);
    return { data: { ok: true } };
  });

  // 保护所有非登录接口
  app.addHook("onRequest", async (request, reply) => {
    const url = request.url.split("?")[0];
    if (!url.startsWith("/api")) return;
    if (OPEN_PATHS.has(url) || url.startsWith(AUTH_PREFIX)) return;
    if (!pinSet()) return;
    if (authenticated(request)) return;
    return reply.code(401).send({ error: { code: "UNAUTHORIZED", message: "请先输入口令" } });
  });
}
