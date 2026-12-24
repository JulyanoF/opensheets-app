import assert from "node:assert/strict";
import test from "node:test";
import { resolvePoolConfig } from "./pool-config";

test("keeps a normal pool on a long-running server", () => {
  const config = resolvePoolConfig({});
  assert.equal(config.max, 10);
  assert.equal(config.idleTimeoutMillis, 30_000);
  assert.equal("options" in config, false);
});

test("respects DB_POOL_MAX on a long-running server", () => {
  assert.equal(resolvePoolConfig({ DB_POOL_MAX: "4" }).max, 4);
});

test("caps each Vercel instance at two connections", () => {
  assert.equal(resolvePoolConfig({ VERCEL: "1" }).max, 2);
  assert.equal(resolvePoolConfig({ VERCEL: "1", DB_POOL_MAX: "10" }).max, 2);
  assert.equal(resolvePoolConfig({ VERCEL_ENV: "production" }).max, 2);
});

test("DB_POOL_MAX can lower the Vercel cap further", () => {
  assert.equal(resolvePoolConfig({ VERCEL: "1", DB_POOL_MAX: "1" }).max, 1);
  assert.equal(resolvePoolConfig({ VERCEL: "1", DB_POOL_MAX: "2" }).max, 2);
});

test("asks PostgreSQL to drop idle sessions server-side on Vercel", () => {
  const config = resolvePoolConfig({ VERCEL: "1" });
  assert.match(config.options ?? "", /idle_session_timeout=10000/);
  assert.match(config.options ?? "", /idle_in_transaction_session_timeout=30000/);
  assert.equal(config.idleTimeoutMillis, 5_000);
});

test("rejects a non-positive DB_POOL_MAX", () => {
  assert.throws(() => resolvePoolConfig({ DB_POOL_MAX: "0" }), /DB_POOL_MAX/);
});

test("Vercel queueing on the single connection does not time out at 5s", () => {
  assert.equal(resolvePoolConfig({ VERCEL: "1" }).connectionTimeoutMillis, 30_000);
  assert.equal(resolvePoolConfig({}).connectionTimeoutMillis, 5_000);
});
