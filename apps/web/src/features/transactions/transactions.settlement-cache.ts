import type {
  PaginatedTransactionsOutput,
  TransactionOutput,
} from "@openmonetis/validators/transactions";

export type SettlementCachePatch = {
  isSettled: boolean;
  settledDate?: string;
  settledAmount?: number;
  accountId?: string;
  lateChargeAmount?: number;
};

function patchItem(item: TransactionOutput, patch: SettlementCachePatch): TransactionOutput {
  if (!patch.isSettled) {
    return {
      ...item,
      isSettled: false,
      settledDate: null,
      settledAmount: null,
      boletoPaymentDate: null,
      lateChargeAmount: 0,
    };
  }
  return {
    ...item,
    isSettled: true,
    settledDate: patch.settledDate ?? item.settledDate ?? null,
    settledAmount: patch.settledAmount ?? item.settledAmount ?? item.plannedAmount ?? null,
    accountId: patch.accountId ?? item.accountId,
    lateChargeAmount: patch.lateChargeAmount ?? item.lateChargeAmount,
  };
}

/**
 * Applies a settle/reopen to one cached transactions payload (list page or
 * detail) so the row flips on tap instead of after the mutation plus every
 * active financial refetch. Returns the original reference when nothing
 * matches, so unrelated cache entries do not re-render.
 */
export function applySettlementToCachedTransactions(
  data: unknown,
  matches: (item: TransactionOutput) => boolean,
  patch: SettlementCachePatch,
): unknown {
  if (!data || typeof data !== "object") return data;
  const list = data as Partial<PaginatedTransactionsOutput>;
  if (Array.isArray(list.items)) {
    let changed = false;
    const items = list.items.map((item) => {
      if (!matches(item)) return item;
      changed = true;
      return patchItem(item, patch);
    });
    return changed ? { ...list, items } : data;
  }
  const detail = data as Partial<TransactionOutput>;
  if (typeof detail.id === "string" && matches(detail as TransactionOutput)) {
    return patchItem(detail as TransactionOutput, patch);
  }
  return data;
}
