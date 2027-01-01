import Fastify, { type FastifyInstance } from "fastify";
import type { AppEnv } from "./config/env.js";
import { buildLoggerOptions } from "./config/logger.js";
import { registerRequestIdPlugin } from "./plugins/request-id.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import { registerSecurityPlugins } from "./plugins/security.js";
import { registerOpenApiPlugin } from "./plugins/openapi.js";
import { registerHealthRoutes, type HealthDependencies } from "./modules/health/routes.js";
import { registerAuthRoutes } from "./modules/auth/routes.js";
import type { AuthService } from "./modules/auth/service.js";
import { registerCompanyRoutes } from "./modules/companies/routes.js";
import type { CompanyService } from "./modules/companies/service.js";
import type { CompanyRepository } from "./modules/companies/repository.js";
import { registerCategoryRoutes } from "./modules/categories/routes.js";
import type { CategoryService } from "./modules/categories/service.js";
import { registerUploadRoutes } from "./modules/uploads/routes.js";
import { registerProductRoutes } from "./modules/products/routes.js";
import type { ProductService } from "./modules/products/service.js";
import { registerAdminRoutes } from "./modules/admin/routes.js";
import type { AdminService } from "./modules/admin/service.js";
import type { AdminRepository } from "./modules/admin/repository.js";
import { registerSearchRoutes } from "./modules/search/routes.js";
import type { SearchService } from "./modules/search/service.js";
import { registerCommerceRoutes, type CommerceRouteDeps } from "./modules/commerce/routes.js";
import {
  registerRecommendationRoutes,
  type RecommendationDeps
} from "./modules/recommendations/routes.js";
import { registerChatRoutes, type ChatRouteDeps } from "./modules/chat/routes.js";

export interface BuildAppOptions {
  env: AppEnv;
  healthDeps: HealthDependencies;
  authService?: AuthService;
  companyService?: CompanyService;
  companyRepoForUploads?: Pick<CompanyRepository, "findMembershipByUserId">;
  categoryService?: CategoryService;
  productService?: ProductService;
  adminService?: AdminService;
  adminRepoForDashboard?: Pick<AdminRepository, "getSellerDashboard">;
  searchService?: SearchService;
  commerceDeps?: CommerceRouteDeps;
  recommendationDeps?: RecommendationDeps;
  chatDeps?: ChatRouteDeps;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.env.NODE_ENV === "test"
        ? false
        : buildLoggerOptions(options.env),
    bodyLimit: 3 * 1024 * 1024,
    trustProxy: options.env.NODE_ENV === "production",
    genReqId: () => ""
  });

  registerRequestIdPlugin(app);
  registerErrorHandler(app);
  await registerSecurityPlugins(app, options.env);
  await registerOpenApiPlugin(app, options.env);

  await registerHealthRoutes(app, options.healthDeps);

  if (options.authService) {
    await registerAuthRoutes(app, options.authService, options.env);
  }
  if (options.companyService) {
    await registerCompanyRoutes(app, options.companyService, options.env);
  }
  if (options.categoryService) {
    await registerCategoryRoutes(app, options.categoryService, options.env);
  }
  if (options.companyRepoForUploads) {
    await registerUploadRoutes(app, options.companyRepoForUploads, options.env);
  }
  if (options.productService) {
    await registerProductRoutes(app, options.productService, options.env);
  }
  if (options.adminService && options.adminRepoForDashboard && options.companyRepoForUploads) {
    await registerAdminRoutes(
      app,
      options.adminService,
      options.adminRepoForDashboard,
      options.companyRepoForUploads,
      options.env
    );
  }
  if (options.searchService) {
    await registerSearchRoutes(app, options.searchService);
  }
  if (options.commerceDeps) {
    await registerCommerceRoutes(app, options.commerceDeps);
  }
  if (options.recommendationDeps) {
    await registerRecommendationRoutes(app, options.recommendationDeps);
  }
  if (options.chatDeps) {
    await registerChatRoutes(app, options.chatDeps);
  }

  app.get("/api/v1/openapi.json", async () => app.swagger());

  return app;
}
