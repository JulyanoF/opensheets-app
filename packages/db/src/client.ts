import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { resolveDatabaseUrl } from "./database-url";
import { resolvePoolConfig } from "./pool-config";
import * as schema from "./schema";

export const pool = new Pool({
  connectionString: resolveDatabaseUrl(),
  application_name: "openmonetis-api",
  ...resolvePoolConfig(),
});

export const db = drizzle(pool, { schema });
