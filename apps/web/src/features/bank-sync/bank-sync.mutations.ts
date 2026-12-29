import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  confirmBankSyncMatch,
  connectBankSync,
  deleteIncomeSchedule,
  disconnectBankSync,
  ignoreBankSyncMatch,
  nameBankSyncMatch,
  oneOffBankSyncMatch,
  saveIncomeSchedule,
  setOwnTransfersVisibility,
  syncBank,
} from "./bank-sync.api";
import { bankSyncKeys } from "./bank-sync.queries";

function useBankSyncMutation<TInput>(mutationFn: (input: TInput) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      // Confirm/name/ignore already return the full status: writing it into
      // the cache avoids recomputing the whole pending list on the server
      // a second time through an invalidation refetch. Only the per-match
      // option lists can be stale after a settlement.
      if (
        result !== null &&
        typeof result === "object" &&
        "pending" in result &&
        Array.isArray((result as { pending: unknown }).pending)
      ) {
        queryClient.setQueryData(bankSyncKeys.all, result);
        return queryClient.invalidateQueries({
          queryKey: [...bankSyncKeys.all, "match-options"],
        });
      }
      return queryClient.invalidateQueries({ queryKey: bankSyncKeys.all });
    },
  });
}

export const useConnectBankSyncMutation = () => useBankSyncMutation(connectBankSync);
export const useSyncBankMutation = () => useBankSyncMutation(syncBank);
export const useConfirmBankSyncMatchMutation = () =>
  useBankSyncMutation(
    ({
      id,
      candidateId,
      splitAmounts,
    }: {
      id: string;
      candidateId: string | string[];
      splitAmounts?: number[];
    }) => confirmBankSyncMatch(id, candidateId, splitAmounts),
  );
export const useSaveIncomeScheduleMutation = () =>
  useBankSyncMutation(
    ({ input, id }: { input: Parameters<typeof saveIncomeSchedule>[0]; id?: string }) =>
      saveIncomeSchedule(input, id),
  );
export const useDeleteIncomeScheduleMutation = () => useBankSyncMutation(deleteIncomeSchedule);
export const useNameBankSyncMatchMutation = () =>
  useBankSyncMutation(({ id, name }: { id: string; name: string }) => nameBankSyncMatch(id, name));
export const useOneOffBankSyncMatchMutation = () =>
  useBankSyncMutation(({ id, groupName }: { id: string; groupName?: string }) =>
    oneOffBankSyncMatch(id, groupName),
  );
export const useIgnoreBankSyncMatchMutation = () => useBankSyncMutation(ignoreBankSyncMatch);
export const useDisconnectBankSyncMutation = () => useBankSyncMutation(disconnectBankSync);
export const useSetOwnTransfersVisibilityMutation = () =>
  useBankSyncMutation(setOwnTransfersVisibility);
