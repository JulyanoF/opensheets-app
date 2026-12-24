import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { resolveDatabaseUrl } from "./database-url";
import { resolvePoolConfig } from "./pool-config";
import * as schema from "./schema";

// Singleton per process/instance: bundled chunks and module reloads must
// share one pool instead of each creating its own and multiplying the
// connections held against a small database.
const globalForDb = globalThis as typeof globalThis & {
  __openmonetisPool?: Pool;
  __openmonetisPoolErrorHandler?: boolean;
};

export const pool =
  globalForDb.__openmonetisPool ??
  new Pool({
    connectionString: resolveDatabaseUrl(),
    application_name: "openmonetis-api",
    ...resolvePoolConfig(),
  });
globalForDb.__openmonetisPool = pool;

// PostgreSQL drops idle sessions server-side (idle_session_timeout) while
// a frozen serverless instance cannot run the pool's own idle timer. The
// pool surfaces that as an 'error' event on the idle client; without a
// listener Node treats it as unhandled and kills the process, turning the
// next request into a cold start or a 500. Log and let the pool replace
// the dead client on the next checkout.
if (!globalForDb.__openmonetisPoolErrorHandler) {
  globalForDb.__openmonetisPoolErrorHandler = true;
  pool.on("error", (error) => {
    console.error("[db] idle client error (pool will replace it):", error.message);
  });
}

export const db = drizzle(pool, { schema });
