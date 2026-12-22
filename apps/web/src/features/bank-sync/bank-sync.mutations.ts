import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  confirmBankSyncMatch,
  connectBankSync,
  deleteIncomeSchedule,
  disconnectBankSync,
  ignoreBankSyncMatch,
  nameBankSyncMatch,
  saveIncomeSchedule,
  setOwnTransfersVisibility,
  syncBank,
} from "./bank-sync.api";
import { bankSyncKeys } from "./bank-sync.queries";

function useBankSyncMutation<TInput>(mutationFn: (input: TInput) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bankSyncKeys.all }),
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
export const useIgnoreBankSyncMatchMutation = () => useBankSyncMutation(ignoreBankSyncMatch);
export const useDisconnectBankSyncMutation = () => useBankSyncMutation(disconnectBankSync);
export const useSetOwnTransfersVisibilityMutation = () =>
  useBankSyncMutation(setOwnTransfersVisibility);
