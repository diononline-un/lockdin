import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { getConfig } from "../lib/config";

declare global {
  // eslint-disable-next-line no-var
  var __lockdinPgPool: Pool | undefined;
}

function createPool(): Pool {
  const { databaseUrl, isProduction } = getConfig();
  return new Pool({
    connectionString: databaseUrl,
    max: isProduction ? 20 : 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

/**
 * Shared PostgreSQL connection pool safe across Next.js dev hot-reloads.
 * Exported directly for raw coordination primitives such as `pg_try_advisory_lock`.
 */
export const pool: Pool = globalThis.__lockdinPgPool ?? createPool();

if (process.env.NODE_ENV !== "production") {
  globalThis.__lockdinPgPool = pool;
}

export const db = drizzle(pool, { schema });
export type Database = typeof db;
export { schema };
