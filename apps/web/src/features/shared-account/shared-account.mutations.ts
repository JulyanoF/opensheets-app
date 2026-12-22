import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createSharedInvite,
  leaveShared,
  redeemSharedInvite,
  revokeSharedInvite,
  unlinkShared,
} from "./shared-account.api";
import { sharedAccountKeys } from "./shared-account.queries";

function useM<T,R=unknown>(fn: (i: T) => Promise<R>) {
  const q = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => q.invalidateQueries({ queryKey: sharedAccountKeys.all }),
  });
}
export const useCreateSharedInvite = () => useM<void,Awaited<ReturnType<typeof createSharedInvite>>>(() => createSharedInvite());
export const useRevokeSharedInvite = () => useM<void>(() => revokeSharedInvite());
export const useRedeemSharedInvite = () => useM<string>(redeemSharedInvite);
export const useUnlinkShared = () => useM<string>(unlinkShared);
export const useLeaveShared = () => useM<void>(() => leaveShared());
