import { getCurrentDateInBrazil } from "@openmonetis/shared/date-time";
import type {
  CreateTransactionRefundInput,
  ExportTransactionsQuery,
  TransactionActionScope,
  TransactionOutput,
  UpdateTransactionInput,
} from "@openmonetis/validators/transactions";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  markFinancialQueriesStale,
  refreshFinancialQueries,
} from "@/lib/financial-query-invalidation";
import {
  applyRecurringRuleAction,
  categorizeTransactions,
  createTransaction,
  deleteTransaction,
  deleteTransactions,
  exportTransactions,
  getTransactionImportTemplate,
  importTransactions,
  matchTransactionImport,
  previewTransactionImport,
  refundTransaction,
  renameTransactions,
  settleRecurringOccurrence,
  settleTransactions,
  type TransactionsApiSearch,
  tagTransactions,
  undoTransactionImport,
  updateRecurringRule,
  updateTransaction,
} from "./transactions.api";
import {
  downloadTransactionExport,
  labelTransactionExportFileName,
} from "./transactions.presentation";
import {
  applySettlementToCachedTransactions,
  type SettlementCachePatch,
} from "./transactions.settlement-cache";

type SettlementCacheSnapshot = Array<readonly [readonly unknown[], unknown]>;

/**
 * Flips the settled state in every cached transactions payload right away
 * and returns the snapshot that restores it if the mutation fails. The
 * server result is then reconciled by marking financial queries stale
 * instead of refetching the whole active set behind the tap.
 */
function applyOptimisticSettlement(
  queryClient: QueryClient,
  matches: (item: TransactionOutput) => boolean,
  patch: SettlementCachePatch,
): SettlementCacheSnapshot {
  // Synchronous on purpose: awaiting cancelQueries before patching kept the
  // row unchanged until any in-flight list fetch settled. Cancelling is
  // fired first so a late response cannot overwrite the flipped row, but
  // the patch itself lands in the same tick as the tap.
  void queryClient.cancelQueries({ queryKey: ["transactions"] });
  const snapshot = queryClient.getQueriesData({ queryKey: ["transactions"] });
  for (const [queryKey, data] of snapshot) {
    const next = applySettlementToCachedTransactions(data, matches, patch);
    if (next !== data) queryClient.setQueryData(queryKey, next);
  }
  return snapshot;
}

function rollbackOptimisticSettlement(
  queryClient: QueryClient,
  snapshot: SettlementCacheSnapshot | undefined,
) {
  for (const [queryKey, data] of snapshot ?? []) {
    queryClient.setQueryData(queryKey, data);
  }
}

export function useExportTransactionsMutation() {
  return useMutation({
    mutationFn: async ({
      search,
      format,
      fileLabel,
    }: {
      search: TransactionsApiSearch;
      format: ExportTransactionsQuery["format"];
      fileLabel?: string;
    }) => {
      const file = await exportTransactions(search, format);
      downloadTransactionExport({
        ...file,
        fileName: labelTransactionExportFileName(file.fileName, fileLabel),
      });
      return { rowCount: file.rowCount };
    },
  });
}

export function useCreateTransactionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createTransaction,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}

export function useRefundTransactionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: CreateTransactionRefundInput }) =>
      refundTransaction(id, data),
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}

export function usePreviewTransactionImportMutation() {
  return useMutation({ mutationFn: previewTransactionImport });
}

export function useTransactionImportTemplateMutation() {
  return useMutation({ mutationFn: getTransactionImportTemplate });
}

export function useImportTransactionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: importTransactions,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}

/** Reads the destination's transactions only; nothing changes, so nothing is invalidated. */
export function useMatchTransactionImportMutation() {
  return useMutation({ mutationFn: matchTransactionImport });
}

export function useUndoTransactionImportMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: undoTransactionImport,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
export function useUpdateRecurringRuleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
      scope,
      occurrenceDate,
    }: {
      id: string;
      data: import("@openmonetis/validators/transactions").TransactionInput;
      scope: TransactionActionScope;
      occurrenceDate: string;
    }) => updateRecurringRule(id, data, scope, occurrenceDate),
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}

export function useUpdateTransactionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      id,
      data,
      scope,
    }: {
      id: string;
      data: UpdateTransactionInput;
      scope?: TransactionActionScope;
    }) => updateTransaction(id, data, scope),
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}

export function useDeleteTransactionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteTransaction,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
export function useSettleTransactionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: settleTransactions,
    onMutate: (input) =>
      applyOptimisticSettlement(
        queryClient,
        (item) => item.recordId !== null && input.ids.includes(item.recordId),
        {
          isSettled: input.isSettled,
          settledDate: input.settledDate ?? getCurrentDateInBrazil(),
          settledAmount: input.settledAmount,
          accountId: input.accountId,
          lateChargeAmount: input.lateCharge?.amount,
        },
      ),
    onError: (_error, _input, snapshot) => rollbackOptimisticSettlement(queryClient, snapshot),
    onSuccess: () => {
      void markFinancialQueriesStale(queryClient);
    },
  });
}
export function useCategorizeTransactionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: categorizeTransactions,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
export function useRenameTransactionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: renameTransactions,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
export function useTagTransactionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: tagTransactions,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
export function useDeleteTransactionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteTransactions,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
export function useSettleRecurringOccurrenceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: settleRecurringOccurrence,
    onMutate: (input) =>
      applyOptimisticSettlement(
        queryClient,
        (item) =>
          item.recurringRuleId === input.recurringRuleId &&
          item.purchaseDate === input.purchaseDate,
        {
          isSettled: input.isSettled,
          settledDate: input.settledDate ?? getCurrentDateInBrazil(),
          settledAmount: input.settledAmount,
          accountId: input.accountId,
          lateChargeAmount: input.lateCharge?.amount,
        },
      ),
    onError: (_error, _input, snapshot) => rollbackOptimisticSettlement(queryClient, snapshot),
    onSuccess: () => {
      void markFinancialQueriesStale(queryClient);
    },
  });
}
export function useRecurringRuleActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: applyRecurringRuleAction,
    onSuccess: () => refreshFinancialQueries(queryClient),
  });
}
