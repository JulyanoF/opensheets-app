export type SharedAccountRepository = {
  findOwnerUserId(memberUserId: string): Promise<string | null>;
};

/**
 * Resolves whose financial data a login operates on. A login linked in `shared_account_members`
 * operates on the owner's data; everyone else operates on their own, so unlinked users keep the
 * exact isolation they had before. Resolution is a single hop on purpose: links never chain (the
 * linking script refuses an owner that is itself a member), so the owner is always the data owner.
 *
 * There is no fallback on error: if the lookup fails the request fails instead of silently
 * splitting the member's writes into their own empty account.
 */
export function createSharedAccountService(repository: SharedAccountRepository) {
  return {
    async resolveDataOwnerId(authUserId: string): Promise<string> {
      const ownerUserId = await repository.findOwnerUserId(authUserId);
      return ownerUserId && ownerUserId !== authUserId ? ownerUserId : authUserId;
    },
  };
}

export type SharedAccountService = ReturnType<typeof createSharedAccountService>;
