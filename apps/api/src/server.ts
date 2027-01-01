import "dotenv/config";
import { sql } from "drizzle-orm";
import { createDb } from "@genzify/db";
import { loadEnv } from "./config/env.js";
import { createRedisClient } from "./config/redis.js";
import { createSmtpEmailSender } from "./lib/email.js";
import { createLocalPrivateStorageSigner } from "./lib/storage.js";
import { createAuthRepository } from "./modules/auth/repository.js";
import { createAuthService } from "./modules/auth/service.js";
import { createCompanyRepository } from "./modules/companies/repository.js";
import { createCompanyService } from "./modules/companies/service.js";
import { createCategoryRepository } from "./modules/categories/repository.js";
import { createCategoryService } from "./modules/categories/service.js";
import { createProductRepository } from "./modules/products/repository.js";
import { createProductService } from "./modules/products/service.js";
import { createAdminRepository } from "./modules/admin/repository.js";
import { createAdminService } from "./modules/admin/service.js";
import { buildApp } from "./app.js";

async function start(): Promise<void> {
  const env = loadEnv();
  const dbHandle = createDb(env.DATABASE_URL, env.DB_POOL_MAX);
  const redis = createRedisClient(env.REDIS_URL);

  const authRepo = createAuthRepository(dbHandle.db);
  const emailSender = createSmtpEmailSender(env);
  const authService = createAuthService({
    repo: authRepo,
    emailSender,
    env
  });

  const companyRepo = createCompanyRepository(dbHandle.db);
  const storageSigner = createLocalPrivateStorageSigner(env.API_URL, env.CSRF_SECRET);
  const companyService = createCompanyService({
    repo: companyRepo,
    authRepo,
    storage: storageSigner,
    env
  });

  const categoryRepo = createCategoryRepository(dbHandle.db);
  const categoryService = createCategoryService(categoryRepo);

  const productRepo = createProductRepository(dbHandle.db);
  const productService = createProductService({
    repo: productRepo,
    companyRepo,
    categoryRepo
  });

  const adminRepo = createAdminRepository(dbHandle.db);
  const adminService = createAdminService({
    repo: adminRepo,
    productRepo
  });

  const app = await buildApp({
    env,
    authService,
    companyService,
    companyRepoForUploads: companyRepo,
    categoryService,
    productService,
    adminService,
    adminRepoForDashboard: adminRepo,
    healthDeps: {
      checkDb: async () => {
        await dbHandle.db.execute(sql`SELECT 1`);
        return true;
      },
      checkRedis: async () => {
        if (redis.status === "wait") {
          await redis.connect();
        }
        const pong = await redis.ping();
        return pong === "PONG";
      }
    }
  });

  const shutdown = async (): Promise<void> => {
    app.log.info("Shutting down API server");
    await app.close();
    await dbHandle.close();
    if (redis.status !== "end") {
      redis.disconnect();
    }
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

start().catch((err) => {
  console.error("Failed to start API server:", err);
  process.exit(1);
});
