import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";

export const REQUEST_ID_HEADER = "x-request-id";

export function registerRequestIdPlugin(app: FastifyInstance): void {
  app.addHook("onRequest", async (req, reply) => {
    const incoming = req.headers[REQUEST_ID_HEADER];
    const requestId =
      typeof incoming === "string" && incoming.length > 0 && incoming.length <= 128
        ? incoming
        : randomUUID();
    req.id = requestId;
    reply.header(REQUEST_ID_HEADER, requestId);
  });
}
