import type {
  CreatedSharedAccountInvite,
  SharedAccountStatus,
} from "@openmonetis/validators/shared-account";
import { requestApi } from "@/lib/api-client";

const req = <T>(p: string, i?: RequestInit) => requestApi<T>(p, i, { useResponseMessage: true });
export const getSharedAccount = () => req<SharedAccountStatus>("/shared-account");
export const createSharedInvite = () =>
  req<CreatedSharedAccountInvite>("/shared-account/invites", { method: "POST" });
export const revokeSharedInvite = () =>
  req<SharedAccountStatus>("/shared-account/invites", { method: "DELETE" });
export const redeemSharedInvite = (code: string) =>
  req<SharedAccountStatus>("/shared-account/redeem", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
export const unlinkShared = (email: string) =>
  req<SharedAccountStatus>("/shared-account/unlink", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
export const leaveShared = () =>
  req<SharedAccountStatus>("/shared-account/leave", { method: "POST" });
