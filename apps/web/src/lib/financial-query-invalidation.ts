import type { QueryClient } from "@tanstack/react-query";

// Roots whose data a financial mutation can actually change. Reference data
// (categories, tags, people) and notifications are deliberately absent:
// invalidating them after every settle/edit refetched the whole support set
// plus the notification snapshot (dozens of serialized database round-trips
// in production) behind every tap. Their own mutations pass their root via
// `alsoRefresh`; everything else relies on staleTime.
const financialQueryRoots = new Set([
  "accounts",
  "attachments",
  "bills",
  "budgets",
  "budget-rule",
  "calendar",
  "cards",
  "category-trends",
  "commitments",
  "debts",
  "financial-distribution",
  "dashboard",
  "due-date-rules",
  "installments",
  "inbox",
  "invoices",
  "person-reports",
  "person-settlements",
  "recurring-expenses",
  "recurring-transactions",
  "external-expenses",
  "goals",
  "transactions",
]);

export function refreshFinancialQueries(
  queryClient: QueryClient,
  alsoRefresh: readonly string[] = [],
) {
  const roots = new Set([...financialQueryRoots, ...alsoRefresh]);
  return queryClient.invalidateQueries({
    predicate: (query) => roots.has(String(query.queryKey[0])),
    refetchType: "active",
  });
}

/**
 * Marks financial queries stale without refetching them now. For mutations
 * whose result is already applied to the cache (settle/reopen), awaiting a
 * refetch of every active root (list, accounts, cards) held the tap for
 * seconds in production; the stale data refreshes on the next mount/focus.
 */
export function markFinancialQueriesStale(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: (query) => financialQueryRoots.has(String(query.queryKey[0])),
    refetchType: "none",
  });
}
