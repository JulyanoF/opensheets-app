type PoolEnvironment = Record<string, string | undefined>;

function positiveIntegerFromEnv(environment: PoolEnvironment, name: string, fallback: number) {
  const rawValue = environment[name];
  if (!rawValue) return fallback;

  const value = Number(rawValue);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Pool sizing for the two runtimes this API ships in:
 *
 * - Long-running server (Docker): a normal pool, idle clients closed by the
 *   pool's own timer.
 * - Vercel functions: every warm instance owns its own pool and instances are
 *   frozen between requests, so the pool's idle timer never runs and idle
 *   connections pile up on the database until it runs out of slots
 *   ("remaining connection slots are reserved for roles with the SUPERUSER
 *   attribute"), which is what broke the transactions screen in production
 *   (29 idle connections against max_connections=30). On Vercel each
 *   instance therefore gets a single connection and asks PostgreSQL itself
 *   to drop idle sessions server-side, frozen instance or not.
 */
export function resolvePoolConfig(environment: PoolEnvironment = process.env) {
  const isVercel = environment.VERCEL === "1" || Boolean(environment.VERCEL_ENV);
  const configuredMax = positiveIntegerFromEnv(environment, "DB_POOL_MAX", 10);

  return {
    max: isVercel ? Math.min(configuredMax, 1) : configuredMax,
    connectionTimeoutMillis: positiveIntegerFromEnv(environment, "DB_CONNECTION_TIMEOUT_MS", 5_000),
    idleTimeoutMillis: positiveIntegerFromEnv(
      environment,
      "DB_IDLE_TIMEOUT_MS",
      isVercel ? 10_000 : 30_000,
    ),
    statement_timeout: positiveIntegerFromEnv(environment, "DB_STATEMENT_TIMEOUT_MS", 15_000),
    ...(isVercel
      ? {
          options: "-c idle_session_timeout=30000 -c idle_in_transaction_session_timeout=30000",
        }
      : {}),
  };
}
