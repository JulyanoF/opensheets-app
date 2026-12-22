import { z } from "zod";
export const SharedAccountPersonSchema = z.object({ name: z.string(), email: z.string() });
export const SharedAccountStatusSchema = z.object({
  role: z.enum(["owner", "member", "unlinked"]),
  owner: SharedAccountPersonSchema.nullable(),
  members: z.array(SharedAccountPersonSchema),
  pendingInviteExpiresAt: z.string().nullable(),
});
export type SharedAccountStatus = z.infer<typeof SharedAccountStatusSchema>;
export const CreatedSharedAccountInviteSchema = z.object({
  code: z.string(),
  expiresAt: z.string(),
});
export type CreatedSharedAccountInvite = z.infer<typeof CreatedSharedAccountInviteSchema>;
export const RedeemSharedAccountInviteInputSchema = z
  .object({ code: z.string().trim().min(8).max(64) })
  .openapi("RedeemSharedAccountInviteInput");
export type RedeemSharedAccountInviteInput = z.infer<typeof RedeemSharedAccountInviteInputSchema>;
export const UnlinkSharedAccountInputSchema = z
  .object({ email: z.string().trim().email().max(254) })
  .openapi("UnlinkSharedAccountInput");
