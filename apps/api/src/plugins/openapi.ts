import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import type { AppEnv } from "../config/env.js";

export async function registerOpenApiPlugin(
  app: FastifyInstance,
  env: Pick<AppEnv, "NODE_ENV" | "API_URL">
): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "Genzify API",
        version: "0.1.0",
        description: "Multi-vendor marketplace API"
      },
      servers: [{ url: env.API_URL }]
    }
  });

  if (env.NODE_ENV !== "production") {
    await app.register(swaggerUi, {
      routePrefix: "/api/v1/docs"
    });
  }
}
