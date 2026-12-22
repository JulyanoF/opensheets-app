import { queryOptions } from "@tanstack/react-query";
import { getBankSyncStatus } from "./bank-sync.api";

export const bankSyncKeys = { all: ["bank-sync"] as const };

export function bankSyncQueryOptions() {
  return queryOptions({ queryKey: bankSyncKeys.all, queryFn: getBankSyncStatus });
}
