import type {
  BankSyncMatchOptions,
  BankSyncResult,
  BankSyncStatus,
  ConnectBankSyncInput,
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
export function confirmBankSyncMatch(id: string, candidateId: string) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/confirm`, {
    method: "POST",
    body: JSON.stringify({ candidateId }),
  });
}
export function ignoreBankSyncMatch(id: string) {
  return request<BankSyncStatus>(`/bank-sync/matches/${id}/ignore`, { method: "POST" });
}
export function disconnectBankSync() {
  return request<BankSyncStatus>("/bank-sync", { method: "DELETE" });
}
