import { queryOptions } from "@tanstack/react-query";
import { getSharedAccount } from "./shared-account.api";
export const sharedAccountKeys = { all: ["shared-account"] as const };
export const sharedAccountQueryOptions = () =>
  queryOptions({ queryKey: sharedAccountKeys.all, queryFn: getSharedAccount });
