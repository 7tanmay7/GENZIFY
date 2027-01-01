import "dotenv/config";
import { createDb } from "@genzify/db";
import { loadEnv } from "./config/env.js";
import { createRedisClient } from "./config/redis.js";
import { createRedisCache } from "./lib/cache.js";
import { createCompanyRepository } from "./modules/companies/repository.js";
import { createCategoryRepository } from "./modules/categories/repository.js";
import { createProductRepository } from "./modules/products/repository.js";
import { createProductService } from "./modules/products/service.js";
import { createSearchRepository } from "./modules/search/repository.js";
import { createSearchService } from "./modules/search/service.js";
import { createMcpToolRunner } from "./mcp/tools.js";

/**
 * Standalone MCP entrypoint (JSON-RPC over stdio).
 * Reuses the exact same service functions and permission checks as the HTTP API.
 * The website does not depend on this process.
 */
async function startMcp(): Promise<void> {
  const env = loadEnv();
  const dbHandle = createDb(env.DATABASE_URL, 5);
  const redis = createRedisClient(env.REDIS_URL);
  const cache = createRedisCache(redis);

  const companyRepo = createCompanyRepository(dbHandle.db);
  const categoryRepo = createCategoryRepository(dbHandle.db);
  const productRepo = createProductRepository(dbHandle.db);
  const productService = createProductService({ repo: productRepo, companyRepo, categoryRepo });
  const searchRepo = createSearchRepository(dbHandle.db);
  const searchService = createSearchService({ repo: searchRepo, cache });

  const runner = createMcpToolRunner({ db: dbHandle.db, searchService, productService });

  process.stdin.setEncoding("utf8");
  let buffer = "";
  process.stdin.on("data", async (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line) as {
          id?: string | number;
          params?: { token?: string; name?: string; arguments?: Record<string, unknown> };
        };
        const result = await runner.callTool(
          msg.params?.token ?? "",
          (msg.params?.name ?? "") as "searchProducts",
          msg.params?.arguments ?? {}
        );
        process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n`);
      } catch (err) {
        process.stdout.write(
          `${JSON.stringify({ jsonrpc: "2.0", error: { message: err instanceof Error ? err.message : "MCP error" } })}\n`
        );
      }
    }
  });
}

startMcp().catch((err) => {
  console.error("MCP server failed:", err);
  process.exit(1);
});
