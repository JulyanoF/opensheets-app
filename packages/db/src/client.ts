import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { resolveDatabaseUrl } from "./database-url";
import { resolvePoolConfig } from "./pool-config";
import * as schema from "./schema";

// Singleton per process/instance: bundled chunks and module reloads must
// share one pool instead of each creating its own and multiplying the
// connections held against a small database.
const globalForDb = globalThis as typeof globalThis & { __openmonetisPool?: Pool };

export const pool =
  globalForDb.__openmonetisPool ??
  new Pool({
    connectionString: resolveDatabaseUrl(),
    application_name: "openmonetis-api",
    ...resolvePoolConfig(),
  });
globalForDb.__openmonetisPool = pool;

export const db = drizzle(pool, { schema });
