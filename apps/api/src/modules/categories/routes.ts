import type { FastifyInstance } from "fastify";
import type { AppEnv } from "../../config/env.js";
import { parseInput } from "../../lib/http.js";
import { createAuthHooks } from "../../plugins/auth-guard.js";
import type { CategoryService } from "./service.js";
import { createCategorySchema, updateCategorySchema } from "./schemas.js";

export async function registerCategoryRoutes(
  app: FastifyInstance,
  categoryService: CategoryService,
  env: Pick<AppEnv, "JWT_ACCESS_SECRET">
): Promise<void> {
  const { requireRole } = createAuthHooks(env.JWT_ACCESS_SECRET);

  app.get("/api/v1/categories", async (req) => {
    const categories = await categoryService.listCategories();
    return { data: { categories }, requestId: String(req.id) };
  });

  app.post(
    "/api/v1/admin/categories",
    { preHandler: [requireRole("admin")] },
    async (req, reply) => {
      const input = parseInput(createCategorySchema, req.body);
      const category = await categoryService.createCategory(input);
      reply.status(201).send({ data: { category }, requestId: String(req.id) });
    }
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/admin/categories/:id",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const input = parseInput(updateCategorySchema, req.body);
      const category = await categoryService.updateCategory(req.params.id, input);
      return { data: { category }, requestId: String(req.id) };
    }
  );
}
