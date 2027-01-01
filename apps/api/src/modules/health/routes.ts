import type { FastifyInstance } from "fastify";

export interface HealthDependencies {
  checkDb: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthDependencies
): Promise<void> {
  app.get("/health/live", async (req) => ({
    data: { status: "ok" },
    requestId: String(req.id)
  }));

  app.get("/health/ready", async (req, reply) => {
    const [dbOk, redisOk] = await Promise.all([
      deps.checkDb().catch(() => false),
      deps.checkRedis().catch(() => false)
    ]);

    const ready = dbOk && redisOk;
    reply.status(ready ? 200 : 503).send({
      data: {
        status: ready ? "ready" : "degraded",
        db: dbOk ? "up" : "down",
        redis: redisOk ? "up" : "down"
      },
      requestId: String(req.id)
    });
  });
}
