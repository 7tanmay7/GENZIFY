import { describe, expect, it } from "vitest";
import { loadEnv } from "./config/env.js";
import { buildApp } from "./app.js";

function makeTestEnv() {
  return loadEnv({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "silent",
    WEB_URL: "http://localhost:3000",
    API_URL: "http://localhost:4000"
  });
}

describe("API baseline routes", () => {
  it("returns ok and request id on /health/live", async () => {
    const app = await buildApp({
      env: makeTestEnv(),
      healthDeps: {
        checkDb: async () => true,
        checkRedis: async () => true
      }
    });

    const res = await app.inject({ method: "GET", url: "/health/live" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { status: string }; requestId: string };
    expect(body.data.status).toBe("ok");
    expect(body.requestId).toBeTruthy();
    expect(res.headers["x-request-id"]).toBe(body.requestId);

    await app.close();
  });

  it("reports 200 when ready and 503 when a dependency is down", async () => {
    const healthy = await buildApp({
      env: makeTestEnv(),
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });
    const okRes = await healthy.inject({ method: "GET", url: "/health/ready" });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().data).toEqual({ status: "ready", db: "up", redis: "up" });
    await healthy.close();

    const degraded = await buildApp({
      env: makeTestEnv(),
      healthDeps: { checkDb: async () => false, checkRedis: async () => true }
    });
    const badRes = await degraded.inject({ method: "GET", url: "/health/ready" });
    expect(badRes.statusCode).toBe(503);
    expect(badRes.json().data).toEqual({ status: "degraded", db: "down", redis: "up" });
    await degraded.close();
  });

  it("returns standard error envelope for unknown routes", async () => {
    const app = await buildApp({
      env: makeTestEnv(),
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    const res = await app.inject({ method: "GET", url: "/api/v1/does-not-exist" });
    expect(res.statusCode).toBe(404);
    const body = res.json() as { error: { code: string; message: string }; requestId: string };
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.requestId).toBeTruthy();

    await app.close();
  });

  it("serves OpenAPI 3.1 JSON", async () => {
    const app = await buildApp({
      env: makeTestEnv(),
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    expect(res.json().openapi).toBe("3.1.0");
    await app.close();
  });
});
