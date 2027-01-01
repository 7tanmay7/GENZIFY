import { and, eq, gt, isNull } from "drizzle-orm";
import { schema } from "@genzify/db";
import { createAppError } from "@genzify/shared";
import { generateOpaqueToken, hashToken } from "../lib/crypto.js";
import type { AppDb } from "../modules/auth/repository.js";
import type { ProductService } from "../modules/products/service.js";
import type { SearchService } from "../modules/search/service.js";

export const MCP_SCOPES = ["catalog:read", "seller:products:read", "seller:stock:write"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export interface McpTokenRecord {
  id: string;
  userId: string;
  companyId: string | null;
  scopes: string[];
}

export async function createMcpToken(
  db: AppDb,
  input: { userId: string; companyId: string | null; scopes: McpScope[]; ttlDays?: number }
): Promise<{ id: string; rawToken: string; expiresAt: Date }> {
  const rawToken = `gzmcp_${generateOpaqueToken(24)}`;
  const expiresAt = new Date(Date.now() + (input.ttlDays ?? 30) * 24 * 60 * 60 * 1000);
  const [row] = await db
    .insert(schema.mcpTokens)
    .values({
      userId: input.userId,
      companyId: input.companyId,
      tokenHash: hashToken(rawToken),
      scopes: input.scopes,
      expiresAt
    })
    .returning({ id: schema.mcpTokens.id });
  return { id: row!.id, rawToken, expiresAt };
}

export async function verifyMcpToken(db: AppDb, rawToken: string): Promise<McpTokenRecord | null> {
  const [row] = await db
    .select()
    .from(schema.mcpTokens)
    .where(
      and(
        eq(schema.mcpTokens.tokenHash, hashToken(rawToken)),
        isNull(schema.mcpTokens.revokedAt),
        gt(schema.mcpTokens.expiresAt, new Date())
      )
    )
    .limit(1);
  if (!row) return null;
  return { id: row.id, userId: row.userId, companyId: row.companyId, scopes: row.scopes };
}

export interface McpDeps {
  db: AppDb;
  searchService: SearchService;
  productService: ProductService;
}

export function createMcpToolRunner(deps: McpDeps) {
  async function logCall(
    tokenId: string | null,
    toolName: string,
    inputSanitized: Record<string, unknown>,
    status: "ok" | "error" | "denied",
    startedAt: number
  ) {
    await deps.db.insert(schema.mcpCallLogs).values({
      tokenId,
      toolName,
      inputSanitized,
      status,
      durationMs: Math.max(0, Date.now() - startedAt)
    });
  }

  async function callTool(
    rawToken: string,
    toolName: "searchProducts" | "getProduct" | "listMyProducts" | "updateStock",
    args: Record<string, unknown>
  ) {
    const startedAt = Date.now();
    const token = await verifyMcpToken(deps.db, rawToken);
    if (!token) {
      await logCall(null, toolName, { keys: Object.keys(args) }, "denied", startedAt);
      throw createAppError({ code: "UNAUTHORIZED", statusCode: 401, message: "Invalid or expired MCP token" });
    }

    try {
      if (toolName === "searchProducts") {
        if (!token.scopes.includes("catalog:read")) {
          throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "Missing scope: catalog:read" });
        }
        const q = typeof args.q === "string" ? args.q : "";
        const res = await deps.searchService.search({ q, limit: 10 });
        await logCall(token.id, toolName, { q }, "ok", startedAt);
        return res;
      }

      if (toolName === "getProduct") {
        if (!token.scopes.includes("catalog:read")) {
          throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "Missing scope: catalog:read" });
        }
        const slug = typeof args.slug === "string" ? args.slug : "";
        const res = await deps.productService.getLiveProductBySlug(slug);
        await logCall(token.id, toolName, { slug }, "ok", startedAt);
        return res;
      }

      if (toolName === "listMyProducts") {
        if (!token.scopes.includes("seller:products:read") || !token.companyId) {
          throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "Missing scope: seller:products:read" });
        }
        const res = await deps.productService.listSellerProducts(token.userId, { limit: 20 });
        await logCall(token.id, toolName, {}, "ok", startedAt);
        return res;
      }

      if (toolName === "updateStock") {
        if (!token.scopes.includes("seller:stock:write") || !token.companyId) {
          throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "Missing scope: seller:stock:write" });
        }
        if (args.confirmWrite !== true) {
          throw createAppError({
            code: "BAD_REQUEST",
            statusCode: 400,
            message: "Write confirmation required: pass confirmWrite: true"
          });
        }
        const productId = String(args.productId ?? "");
        const variantId = String(args.variantId ?? "");
        const stock = Number(args.stock);
        const res = await deps.productService.updatePriceStock(
          token.userId,
          productId,
          { variantId, stock },
          "mcp"
        );
        await logCall(token.id, toolName, { productId, variantId, stock }, "ok", startedAt);
        return res;
      }

      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: `Unknown tool: ${toolName}` });
    } catch (err) {
      const denied = (err as { statusCode?: number }).statusCode === 403;
      await logCall(token.id, toolName, { keys: Object.keys(args) }, denied ? "denied" : "error", startedAt);
      throw err;
    }
  }

  return { callTool };
}
