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
  return createMiddleware<{ Variables: ApiVariables }>(async (context, next) => {
    const session = await getSession(context.req.raw.headers);

    if (!session) {
      return context.json(fail("Authentication required", "unauthorized"), 401);
    }

    const authUserId = session.user.id;
    context.set("authUserId", authUserId);
    context.set("userId", resolveDataOwnerId ? await resolveDataOwnerId(authUserId) : authUserId);
    await next();
  });
}
