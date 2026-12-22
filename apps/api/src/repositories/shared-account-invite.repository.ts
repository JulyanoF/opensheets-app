import { db, sharedAccountInvites, sharedAccountMembers, user } from "@openmonetis/db";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { InviteRepository } from "../services/shared-account-invite.service";

export const sharedAccountInviteRepository: InviteRepository = {
  async status(userId) {
    const [me] = await db
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    const [link] = await db
      .select({ ownerUserId: sharedAccountMembers.ownerUserId })
      .from(sharedAccountMembers)
      .where(eq(sharedAccountMembers.memberUserId, userId))
      .limit(1);
    if (link) {
      const [owner] = await db
        .select({ name: user.name, email: user.email })
        .from(user)
        .where(eq(user.id, link.ownerUserId))
        .limit(1);
      return { role: "member", owner: owner ?? null, members: [], pendingInviteExpiresAt: null };
    }
    const members = await db
      .select({ name: user.name, email: user.email })
      .from(sharedAccountMembers)
      .innerJoin(user, eq(user.id, sharedAccountMembers.memberUserId))
      .where(eq(sharedAccountMembers.ownerUserId, userId));
    const [invite] = await db
      .select({ expiresAt: sharedAccountInvites.expiresAt })
      .from(sharedAccountInvites)
      .where(
        and(
          eq(sharedAccountInvites.ownerUserId, userId),
          isNull(sharedAccountInvites.usedAt),
          isNull(sharedAccountInvites.revokedAt),
          gt(sharedAccountInvites.expiresAt, new Date()),
        ),
      )
      .limit(1);
    return {
      role: members.length ? "owner" : "unlinked",
      owner: me ?? null,
      members,
      pendingInviteExpiresAt: invite?.expiresAt.toISOString() ?? null,
    };
  },
  async isMember(userId) {
    const [r] = await db
      .select({ id: sharedAccountMembers.memberUserId })
      .from(sharedAccountMembers)
      .where(eq(sharedAccountMembers.memberUserId, userId))
      .limit(1);
    return !!r;
  },
  async hasMembers(userId) {
    const [r] = await db
      .select({ id: sharedAccountMembers.memberUserId })
      .from(sharedAccountMembers)
      .where(eq(sharedAccountMembers.ownerUserId, userId))
      .limit(1);
    return !!r;
  },
  async createInvite(ownerUserId, codeHash, expiresAt) {
    await db.insert(sharedAccountInvites).values({ ownerUserId, codeHash, expiresAt });
  },
  async revokeInvites(ownerUserId) {
    await db
      .update(sharedAccountInvites)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sharedAccountInvites.ownerUserId, ownerUserId),
          isNull(sharedAccountInvites.usedAt),
          isNull(sharedAccountInvites.revokedAt),
        ),
      );
  },
  async redeem(memberUserId, codeHash, now) {
    return db.transaction(async (tx) => {
      const [invite] = await tx
        .select()
        .from(sharedAccountInvites)
        .where(
          and(
            eq(sharedAccountInvites.codeHash, codeHash),
            isNull(sharedAccountInvites.usedAt),
            isNull(sharedAccountInvites.revokedAt),
            gt(sharedAccountInvites.expiresAt, now),
          ),
        )
        .limit(1)
        .for("update");
      if (!invite) return "invalid" as const;
      if (invite.ownerUserId === memberUserId) return "self" as const;
      const [ownerLink] = await tx
        .select({ id: sharedAccountMembers.memberUserId })
        .from(sharedAccountMembers)
        .where(eq(sharedAccountMembers.memberUserId, invite.ownerUserId))
        .limit(1);
      if (ownerLink) return "owner-is-member" as const;
      await tx
        .insert(sharedAccountMembers)
        .values({ memberUserId, ownerUserId: invite.ownerUserId });
      await tx
        .update(sharedAccountInvites)
        .set({ usedAt: now, usedByUserId: memberUserId })
        .where(eq(sharedAccountInvites.id, invite.id));
      return "ok" as const;
    });
  },
  async unlinkMember(ownerUserId, memberEmail) {
    const [member] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, memberEmail.toLowerCase()))
      .limit(1);
    if (!member) return false;
    const removed = await db
      .delete(sharedAccountMembers)
      .where(
        and(
          eq(sharedAccountMembers.ownerUserId, ownerUserId),
          eq(sharedAccountMembers.memberUserId, member.id),
        ),
      )
      .returning({ id: sharedAccountMembers.memberUserId });
    return removed.length > 0;
  },
  async leave(memberUserId) {
    const removed = await db
      .delete(sharedAccountMembers)
      .where(eq(sharedAccountMembers.memberUserId, memberUserId))
      .returning({ id: sharedAccountMembers.memberUserId });
    return removed.length > 0;
  },
};
