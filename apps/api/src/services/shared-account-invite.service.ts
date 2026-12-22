import { createHash, randomBytes } from "node:crypto";
import { badRequest, conflict } from "../utils/errors";

export type SharedPerson = { name: string; email: string };
export type SharedStatus = {
  role: "owner" | "member" | "unlinked";
  owner: SharedPerson | null;
  members: SharedPerson[];
  pendingInviteExpiresAt: string | null;
};
export type InviteRepository = {
  status(userId: string): Promise<SharedStatus>;
  isMember(userId: string): Promise<boolean>;
  hasMembers(userId: string): Promise<boolean>;
  createInvite(ownerUserId: string, codeHash: string, expiresAt: Date): Promise<void>;
  revokeInvites(ownerUserId: string): Promise<void>;
  redeem(
    memberUserId: string,
    codeHash: string,
    now: Date,
  ): Promise<"ok" | "invalid" | "self" | "owner-is-member">;
  unlinkMember(ownerUserId: string, memberEmail: string): Promise<boolean>;
  leave(memberUserId: string): Promise<boolean>;
};
export const hashInviteCode = (code: string) =>
  createHash("sha256")
    .update(
      code
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, ""),
    )
    .digest("hex");
export function createSharedAccountInviteService(repo: InviteRepository, now = () => new Date()) {
  return {
    status: (userId: string) => repo.status(userId),
    async createInvite(userId: string) {
      if (await repo.isMember(userId))
        throw conflict(
          "Você já está vinculado a outra conta e não pode gerar código.",
          "shared_account_member_cannot_invite",
        );
      const raw = randomBytes(9)
        .toString("base64url")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 12)
        .padEnd(12, "0");
      const code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
      const expiresAt = new Date(now().getTime() + 24 * 60 * 60 * 1000);
      await repo.revokeInvites(userId);
      await repo.createInvite(userId, hashInviteCode(code), expiresAt);
      return { code, expiresAt: expiresAt.toISOString() };
    },
    async redeem(userId: string, code: string) {
      if (await repo.isMember(userId))
        throw conflict("Sua conta já está vinculada.", "shared_account_already_linked");
      if (await repo.hasMembers(userId))
        throw conflict(
          "Sua conta já tem pessoas vinculadas; desvincule antes de entrar em outra conta.",
          "shared_account_owner_cannot_join",
        );
      const result = await repo.redeem(userId, hashInviteCode(code), now());
      if (result === "invalid")
        throw badRequest("Código inválido, expirado ou já usado.", "shared_account_invite_invalid");
      if (result === "self")
        throw badRequest("Você não pode usar o próprio código.", "shared_account_invite_self");
      if (result === "owner-is-member")
        throw conflict("Esse código não pode mais ser usado.", "shared_account_invite_invalid");
      return repo.status(userId);
    },
    async revokeInvite(userId: string) {
      await repo.revokeInvites(userId);
      return repo.status(userId);
    },
    async unlink(userId: string, memberEmail: string) {
      if (!(await repo.unlinkMember(userId, memberEmail)))
        throw badRequest("Vínculo não encontrado.", "shared_account_link_not_found");
      return repo.status(userId);
    },
    async leave(userId: string) {
      if (!(await repo.leave(userId)))
        throw badRequest("Você não está vinculado a outra conta.", "shared_account_not_linked");
      return repo.status(userId);
    },
  };
}
