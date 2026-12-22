import { db, sharedAccountMembers } from "@openmonetis/db";
import { eq } from "drizzle-orm";
import type { SharedAccountRepository } from "../services/shared-account.service";

export const sharedAccountRepository: SharedAccountRepository & {
  hasMembers(ownerUserId: string): Promise<boolean>;
  listLinks(): Promise<Array<{ memberUserId: string; ownerUserId: string }>>;
  link(memberUserId: string, ownerUserId: string): Promise<void>;
  unlink(memberUserId: string): Promise<boolean>;
} = {
  async findOwnerUserId(memberUserId) {
    const [link] = await db
      .select({ ownerUserId: sharedAccountMembers.ownerUserId })
      .from(sharedAccountMembers)
      .where(eq(sharedAccountMembers.memberUserId, memberUserId))
      .limit(1);
    return link?.ownerUserId ?? null;
  },

  async hasMembers(ownerUserId) {
    const [link] = await db
      .select({ memberUserId: sharedAccountMembers.memberUserId })
      .from(sharedAccountMembers)
      .where(eq(sharedAccountMembers.ownerUserId, ownerUserId))
      .limit(1);
    return Boolean(link);
  },

  async listLinks() {
    return db
      .select({
        memberUserId: sharedAccountMembers.memberUserId,
        ownerUserId: sharedAccountMembers.ownerUserId,
      })
      .from(sharedAccountMembers);
  },

  async link(memberUserId, ownerUserId) {
    await db.insert(sharedAccountMembers).values({ memberUserId, ownerUserId });
  },

  async unlink(memberUserId) {
    const removed = await db
      .delete(sharedAccountMembers)
      .where(eq(sharedAccountMembers.memberUserId, memberUserId))
      .returning({ memberUserId: sharedAccountMembers.memberUserId });
    return removed.length > 0;
  },
};
