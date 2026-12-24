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
 *   instance therefore asks PostgreSQL itself to drop idle sessions
 *   server-side after 10s, frozen instance or not, which bounds how long
 *   a frozen instance can hold connections.
 *
 *   The per-instance cap is 2: a cap of 3 exhausted a 30-connection
 *   database ("too many clients already") back when idle connections
 *   were only dropped by the frozen pool timer. With the server-side
 *   idle_session_timeout below bounding how long a frozen instance can
 *   hold connections, 2 lets a request's parallel queries (and Fluid
 *   compute's concurrent requests on one instance) overlap instead of
 *   serializing every round-trip behind a single connection, which made
 *   every screen take seconds. The app role's connection limit remains
 *   the hard bound if many instances warm up at once.
 */
const VERCEL_POOL_MAX = 2;

export function resolvePoolConfig(environment: PoolEnvironment = process.env) {
  const isVercel = environment.VERCEL === "1" || Boolean(environment.VERCEL_ENV);
  const configuredMax = positiveIntegerFromEnv(environment, "DB_POOL_MAX", 10);

  return {
    max: isVercel ? Math.min(configuredMax, VERCEL_POOL_MAX) : configuredMax,
    // On Vercel the single connection serializes a request's parallel
    // queries, and pg counts queueing for that connection against this
    // timeout: 5s expired while earlier queries were still running
    // ("timeout exceeded when trying to connect" on a healthy database).
    connectionTimeoutMillis: positiveIntegerFromEnv(
      environment,
      "DB_CONNECTION_TIMEOUT_MS",
      isVercel ? 30_000 : 5_000,
    ),
    idleTimeoutMillis: positiveIntegerFromEnv(
      environment,
      "DB_IDLE_TIMEOUT_MS",
      isVercel ? 5_000 : 30_000,
    ),
    statement_timeout: positiveIntegerFromEnv(environment, "DB_STATEMENT_TIMEOUT_MS", 15_000),
    ...(isVercel
      ? {
          options: "-c idle_session_timeout=10000 -c idle_in_transaction_session_timeout=30000",
        }
      : {}),
  };
}
