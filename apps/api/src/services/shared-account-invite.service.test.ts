import assert from "node:assert/strict";
import test from "node:test";
import {
  createSharedAccountInviteService,
  hashInviteCode,
  type InviteRepository,
} from "./shared-account-invite.service";

function repo(over: Partial<InviteRepository> = {}): InviteRepository {
  return {
    async status() {
      return { role: "unlinked", owner: null, members: [], pendingInviteExpiresAt: null };
    },
    async isMember() {
      return false;
    },
    async hasMembers() {
      return false;
    },
    async createInvite() {},
    async revokeInvites() {},
    async redeem() {
      return "ok";
    },
    async unlinkMember() {
      return true;
    },
    async leave() {
      return true;
    },
    ...over,
  };
}
test("invite code is hashed, formatted and expires in 24h", async () => {
  let hash = "";
  let exp = new Date();
  const s = createSharedAccountInviteService(
    repo({
      async createInvite(_o, h, e) {
        hash = h;
        exp = e;
      },
    }),
    () => new Date("2026-12-22T12:00:00Z"),
  );
  const r = await s.createInvite("owner");
  assert.match(r.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(hash, hashInviteCode(r.code));
  assert.equal(exp.toISOString(), "2026-12-23T12:00:00.000Z");
});
test("member cannot invite or redeem again", async () => {
  const s = createSharedAccountInviteService(
    repo({
      async isMember() {
        return true;
      },
    }),
  );
  await assert.rejects(s.createInvite("m"), /já está vinculado/);
  await assert.rejects(s.redeem("m", "ABCD-EFGH-IJKL"), /já está vinculada/);
});
test("invalid code rejected", async () => {
  const s = createSharedAccountInviteService(
    repo({
      async redeem() {
        return "invalid";
      },
    }),
  );
  await assert.rejects(s.redeem("m", "ABCD-EFGH-IJKL"), /inválido/);
});
