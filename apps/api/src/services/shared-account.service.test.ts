import assert from "node:assert/strict";
import test from "node:test";
import { createSharedAccountService } from "./shared-account.service";

test("linked member resolves to the data owner", async () => {
  const service = createSharedAccountService({
    async findOwnerUserId(memberUserId) {
      return memberUserId === "member" ? "owner" : null;
    },
  });

  assert.equal(await service.resolveDataOwnerId("member"), "owner");
});

test("unlinked users keep operating on their own data", async () => {
  const service = createSharedAccountService({
    async findOwnerUserId() {
      return null;
    },
  });

  assert.equal(await service.resolveDataOwnerId("owner"), "owner");
  assert.equal(await service.resolveDataOwnerId("stranger"), "stranger");
});

test("a self link never changes the data owner", async () => {
  const service = createSharedAccountService({
    async findOwnerUserId(memberUserId) {
      return memberUserId;
    },
  });

  assert.equal(await service.resolveDataOwnerId("member"), "member");
});

test("lookup failures propagate instead of falling back to the member account", async () => {
  const service = createSharedAccountService({
    async findOwnerUserId() {
      throw new Error("database unavailable");
    },
  });

  await assert.rejects(service.resolveDataOwnerId("member"), /database unavailable/);
});

test("concurrent resolutions for one login share a single lookup", async () => {
  let lookups = 0;
  const service = createSharedAccountService({
    async findOwnerUserId() {
      lookups += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "owner";
    },
  });

  const results = await Promise.all(
    Array.from({ length: 7 }, () => service.resolveDataOwnerId("member")),
  );

  assert.deepEqual(results, Array(7).fill("owner"));
  assert.equal(lookups, 1);
});

test("the resolved owner is cached until the TTL expires", async () => {
  let lookups = 0;
  let currentTime = 1_000;
  const service = createSharedAccountService(
    {
      async findOwnerUserId() {
        lookups += 1;
        return lookups === 1 ? "owner" : null;
      },
    },
    { cacheTtlMs: 30_000, now: () => currentTime },
  );

  assert.equal(await service.resolveDataOwnerId("member"), "owner");
  currentTime += 29_999;
  assert.equal(await service.resolveDataOwnerId("member"), "owner");
  assert.equal(lookups, 1);

  // After the TTL an unlink is picked up again.
  currentTime += 2;
  assert.equal(await service.resolveDataOwnerId("member"), "member");
  assert.equal(lookups, 2);
});

test("lookup failures are not cached", async () => {
  let lookups = 0;
  const service = createSharedAccountService({
    async findOwnerUserId() {
      lookups += 1;
      if (lookups === 1) throw new Error("database unavailable");
      return "owner";
    },
  });

  await assert.rejects(service.resolveDataOwnerId("member"), /database unavailable/);
  assert.equal(await service.resolveDataOwnerId("member"), "owner");
  assert.equal(lookups, 2);
});
