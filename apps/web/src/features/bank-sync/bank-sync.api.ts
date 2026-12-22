import type {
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
export function ignoreBankSyncMatch(id: string) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/ignore`, { method: "POST" });
}
export function disconnectBankSync() {
  return request<BankSyncStatus>("/bank-sync", { method: "DELETE" });
}
