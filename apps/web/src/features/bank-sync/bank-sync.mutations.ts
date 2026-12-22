import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  confirmBankSyncMatch,
  connectBankSync,
  disconnectBankSync,
  ignoreBankSyncMatch,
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
  useBankSyncMutation(({ id, candidateId }: { id: string; candidateId: string }) =>
    confirmBankSyncMatch(id, candidateId),
  );
export const useIgnoreBankSyncMatchMutation = () => useBankSyncMutation(ignoreBankSyncMatch);
export const useDisconnectBankSyncMutation = () => useBankSyncMutation(disconnectBankSync);
