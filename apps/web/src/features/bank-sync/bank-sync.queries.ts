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
  return queryOptions({ queryKey: bankSyncKeys.all, queryFn: getBankSyncStatus });
}

export function bankSyncMatchOptionsQueryOptions(id: string, search: string, enabled: boolean) {
  return queryOptions({
    queryKey: [...bankSyncKeys.all, "match-options", id, search.trim()] as const,
    queryFn: () => getBankSyncMatchOptions(id, search),
    enabled,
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
