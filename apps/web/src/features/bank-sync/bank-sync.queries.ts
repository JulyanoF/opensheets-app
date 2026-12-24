import type { TransactionOutput } from "@openmonetis/validators/transactions";
import { queryOptions } from "@tanstack/react-query";
import {
  getBankCardBill,
  getBankStatementEntry,
  getBankSyncMatchOptions,
  getBankSyncStatus,
} from "./bank-sync.api";

export const bankSyncKeys = { all: ["bank-sync"] as const };

export function bankSyncQueryOptions() {
  // Status is a heavy read (pending resolution phases on the server) and
  // both the auto-sync check and the sync button mount it on the
  // lançamentos screen. A short freshness window keeps screen opens and
  // focus returns from recomputing it; opening the sync dialog and every
  // confirm/name/ignore still force fresh data.
  return queryOptions({
    queryKey: bankSyncKeys.all,
    queryFn: getBankSyncStatus,
    staleTime: 60_000,
  });
}

/**
 * Options are fetched once per pending match and filtered locally while
 * typing: a request per keystroke re-ran the whole three-month candidate
 * listing on the server and took over ten seconds per letter.
 */
export function bankSyncMatchOptionsQueryOptions(id: string, enabled: boolean) {
  return queryOptions({
    queryKey: [...bankSyncKeys.all, "match-options", id] as const,
    queryFn: () => getBankSyncMatchOptions(id, ""),
    enabled,
    staleTime: 60_000,
  });
}

/** Fatura purchases for the card lançamento being opened (not Integrações). */
export function bankCardBillQueryOptions(detail: TransactionOutput) {
  const normalized = detail.name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const enabled = normalized.includes("cartao") || Boolean(detail.invoicePaymentCardName);
  const query = {
    name: detail.name,
    period: detail.period,
    dueDate: detail.dueDate ?? undefined,
    amount: detail.settledAmount ?? detail.displayAmount,
    personName: detail.personName,
    personId: detail.personId,
    cardName: detail.invoicePaymentCardName ?? detail.cardName ?? undefined,
    accountName: detail.accountName ?? undefined,
  };
  return queryOptions({
    queryKey: [...bankSyncKeys.all, "card-bill", query] as const,
    queryFn: () => getBankCardBill(query),
    enabled,
  });
}

/** Bank statement entry behind the settled lançamento being opened. */
export function bankStatementEntryQueryOptions(detail: TransactionOutput) {
  const query = {
    name: detail.name,
    amount: detail.settledAmount ?? 0,
    date: detail.settledDate ?? "",
  };
  return queryOptions({
    queryKey: [...bankSyncKeys.all, "statement-entry", query] as const,
    queryFn: () => getBankStatementEntry(query),
    enabled: Boolean(detail.settledAmount && detail.settledDate),
  });
}
