import { fail } from "@openmonetis/shared/api";
import { createMiddleware } from "hono/factory";
import type { ApiVariables } from "../types/context";

export type SessionLookup = (headers: Headers) => Promise<{ user: { id: string } } | null>;

export type RequireAuthDependencies = {
  getSession: SessionLookup;
  /**
   * When provided, `userId` becomes the shared-account data owner for linked logins and
   * `authUserId` keeps the login identity. Omit it for personal routes (settings, preferences,
   * device tokens, pairing, person connections, AI, releases) so those always act on the login
   * itself — in particular a member can never reset or delete the owner's account.
   */
  resolveDataOwnerId?: (authUserId: string) => Promise<string>;
};

export function createRequireAuth({ getSession, resolveDataOwnerId }: RequireAuthDependencies) {
  const scope = resolveDataOwnerId ? "shared" : "personal";
  return createMiddleware<{ Variables: ApiVariables }>(async (context, next) => {
    // Routes are mounted as both "/categories" and "/categories/*", so
    // this middleware runs twice for the collection path. Resolving the
    // session again costs two database round-trips per request whenever
    // the cookie cache is absent or expired.
    if (context.get("authScope") === scope && context.get("authUserId")) {
      await next();
      return;
    }
    let authUserId = context.get("authUserId");
    if (!authUserId) {
      const session = await getSession(context.req.raw.headers);
      if (!session) {
        return context.json(fail("Authentication required", "unauthorized"), 401);
      }
      authUserId = session.user.id;
      context.set("authUserId", authUserId);
    }
    context.set("userId", resolveDataOwnerId ? await resolveDataOwnerId(authUserId) : authUserId);
    context.set("authScope", scope);
    await next();
  });
}
