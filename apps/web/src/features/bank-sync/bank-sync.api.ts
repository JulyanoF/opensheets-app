import type {
  BankCardBillForTransaction,
  BankCardBillQuery,
  BankStatementEntryForTransaction,
  BankStatementEntryQuery,
  BankSyncMatchOptions,
  BankSyncResult,
  BankSyncStatus,
  ConnectBankSyncInput,
  SaveIncomeScheduleInput,
} from "@openmonetis/validators/bank-sync";
import { requestApi } from "@/lib/api-client";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return requestApi<T>(path, init, { useResponseMessage: true });
}

export function getBankSyncStatus() {
  return request<BankSyncStatus>("/bank-sync");
}
export function getBankCardBill(query: BankCardBillQuery) {
  const params = new URLSearchParams({ name: query.name, period: query.period });
  if (query.dueDate) params.set("dueDate", query.dueDate);
  if (query.amount !== undefined) params.set("amount", String(query.amount));
  if (query.personName) params.set("personName", query.personName);
  if (query.personId) params.set("personId", query.personId);
  if (query.cardName) params.set("cardName", query.cardName);
  if (query.accountName) params.set("accountName", query.accountName);
  return request<BankCardBillForTransaction>(`/bank-sync/card-bill?${params.toString()}`);
}
export function getBankStatementEntry(query: BankStatementEntryQuery) {
  const params = new URLSearchParams({
    name: query.name,
    amount: String(query.amount),
    date: query.date,
  });
  return request<BankStatementEntryForTransaction>(
    `/bank-sync/statement-entry?${params.toString()}`,
  );
}
export function connectBankSync(input: ConnectBankSyncInput) {
  return request<BankSyncResult>("/bank-sync/connect", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
export function syncBank(month?: string) {
  return request<BankSyncResult>("/bank-sync/sync", {
    method: "POST",
    body: JSON.stringify(month ? { month } : {}),
  });
}
export function getBankSyncMatchOptions(id: string, search: string) {
  const query = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : "";
  return request<BankSyncMatchOptions>(`/bank-sync/matches/${id}/options${query}`);
}
export function confirmBankSyncMatch(
  id: string,
  candidateId: string | string[],
  splitAmounts?: number[],
) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/confirm`, {
    method: "POST",
    body: JSON.stringify(
      Array.isArray(candidateId) ? { candidateIds: candidateId, splitAmounts } : { candidateId },
    ),
  });
}
export function saveIncomeSchedule(input: SaveIncomeScheduleInput, id?: string) {
  return request<BankSyncStatus>(
    id ? `/bank-sync/income-schedules/${id}` : "/bank-sync/income-schedules",
    {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(input),
    },
  );
}
export function deleteIncomeSchedule(id: string) {
  return request<BankSyncStatus>(`/bank-sync/income-schedules/${id}`, { method: "DELETE" });
}
export function nameBankSyncMatch(id: string, name: string) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/name`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}
export function oneOffBankSyncMatch(id: string, groupName?: string) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/one-off`, {
    method: "POST",
    body: JSON.stringify(groupName ? { groupName } : {}),
  });
}
export function ignoreBankSyncMatch(id: string) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/ignore`, { method: "POST" });
}
export function disconnectBankSync() {
  return request<BankSyncStatus>("/bank-sync", { method: "DELETE" });
}
export function setOwnTransfersVisibility(visibility: "hide" | "show") {
  return request<BankSyncStatus>("/bank-sync/own-transfers-visibility", {
    method: "PUT",
    body: JSON.stringify({ visibility }),
  });
}
