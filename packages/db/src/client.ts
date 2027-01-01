import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema/index.js";

export interface DbHandle {
  pool: Pool;
  db: ReturnType<typeof drizzle<typeof schema>>;
  close: () => Promise<void>;
}

export function createDb(connectionString: string, maxConnections = 20): DbHandle {
  const pool = new Pool({
    connectionString,
    max: maxConnections,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000
  });

  const db = drizzle(pool, { schema });

  return {
    pool,
    db,
    close: async () => {
      await pool.end();
    }
  };
}
