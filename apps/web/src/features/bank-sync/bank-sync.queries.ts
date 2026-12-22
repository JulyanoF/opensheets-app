import { queryOptions } from "@tanstack/react-query";
import { getBankSyncMatchOptions, getBankSyncStatus } from "./bank-sync.api";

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
