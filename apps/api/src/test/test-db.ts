import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { createDb, schema } from "@genzify/db";
import type { AppDb } from "../modules/auth/repository.js";

export interface TestDbHandle {
  db: AppDb;
  engine: "postgres" | "pglite";
  close: () => Promise<void>;
}

const MIGRATION_FILE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/db/migrations/0000_lean_nicolaos.sql"
);

/**
 * Provides a real PostgreSQL database for integration tests.
 * Uses DATABASE_TEST_URL when available (CI / Docker), and falls back to
 * in-memory real PostgreSQL (PGlite WASM) with pg_trgm and pgcrypto locally.
 */
export async function createTestDb(): Promise<TestDbHandle> {
  const testUrl = process.env.DATABASE_TEST_URL;
  if (testUrl) {
    const handle = createDb(testUrl, 5);
    return {
      db: handle.db,
      engine: "postgres",
      close: handle.close
    };
  }

  const client = new PGlite({
    extensions: { pg_trgm, pgcrypto }
  });
  await client.waitReady;
  await client.exec("CREATE EXTENSION IF NOT EXISTS pg_trgm;");
  await client.exec("CREATE EXTENSION IF NOT EXISTS pgcrypto;");

  const migrationSql = await readFile(MIGRATION_FILE, "utf8");
  const statements = migrationSql
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const stmt of statements) {
    // Skip pgvector-only tables/constraints/indexes when running PGlite without pgvector.
    if (
      stmt.includes("vector(768)") ||
      stmt.includes("vector_cosine_ops") ||
      stmt.includes('"faq_chunks"') ||
      stmt.includes('"product_embeddings"')
    ) {
      continue;
    }
    await client.exec(stmt);
  }

  const db = drizzlePglite(client, { schema }) as unknown as AppDb;

  return {
    db,
    engine: "pglite",
    close: async () => {
      await client.close();
    }
  };
}
