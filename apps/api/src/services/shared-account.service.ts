export type SharedAccountRepository = {
  findOwnerUserId(memberUserId: string): Promise<string | null>;
};

export type SharedAccountServiceOptions = {
  /** How long a resolved owner stays cached in this process. Default 30s. */
  cacheTtlMs?: number;
  now?: () => number;
};

const DEFAULT_CACHE_TTL_MS = 30_000;

/**
 * Resolves whose financial data a login operates on. A login linked in `shared_account_members`
 * operates on the owner's data; everyone else operates on their own, so unlinked users keep the
 * exact isolation they had before. Resolution is a single hop on purpose: links never chain (the
 * linking script refuses an owner that is itself a member), so the owner is always the data owner.
 *
 * There is no fallback on error: if the lookup fails the request fails instead of silently
 * splitting the member's writes into their own empty account.
 *
 * Every financial request resolves the owner, and one screen fires ~7 of them at once, so
 * concurrent resolutions for the same login share a single lookup and the result is cached
 * briefly in-process. Links only change through the operator script, so a link/unlink takes
 * effect within the TTL (30s) per warm instance instead of on the very next request; that
 * bound is the price of not paying one database round-trip per request. Failures are never
 * cached.
 */
export function createSharedAccountService(
  repository: SharedAccountRepository,
  options: SharedAccountServiceOptions = {},
) {
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { ownerUserId: string; expiresAt: number }>();
  const inFlight = new Map<string, Promise<string>>();

  return {
    async resolveDataOwnerId(authUserId: string): Promise<string> {
      const cached = cache.get(authUserId);
      if (cached && cached.expiresAt > now()) return cached.ownerUserId;

      const pending = inFlight.get(authUserId);
      if (pending) return pending;

      const resolution = (async () => {
        const ownerUserId = await repository.findOwnerUserId(authUserId);
        const resolved = ownerUserId && ownerUserId !== authUserId ? ownerUserId : authUserId;
        cache.set(authUserId, { ownerUserId: resolved, expiresAt: now() + cacheTtlMs });
        return resolved;
      })();
      inFlight.set(authUserId, resolution);
      try {
        return await resolution;
      } finally {
        inFlight.delete(authUserId);
      }
    },
  };
}

export type SharedAccountService = ReturnType<typeof createSharedAccountService>;
