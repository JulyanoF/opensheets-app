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
