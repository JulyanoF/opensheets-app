import { createHash } from "node:crypto";
import { auth } from "../auth";

// Session resolution is two database queries (session + user) at ~125ms
// round-trip in production, paid by every API request whenever the
// better-auth cookie cache is absent or expired — and a screen fires ~10
// requests at once, all queueing behind the same lookup. Cache positive
// resolutions in-process for 30s, keyed by a hash of the credential
// headers (never the raw token), with single-flight for concurrent
// requests. A revoked session can therefore keep working for up to 30s
// on a warm instance, the same bound the cookie cache and the
// shared-account resolution already accept; sensitive operations bypass
// this path through the auth handler itself.
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; userId: string }>();
const inflight = new Map<string, Promise<{ user: { id: string } } | null>>();

function credentialKey(headers: Headers): string | null {
  const credential = headers.get("cookie") ?? headers.get("authorization");
  if (!credential) return null;
  return createHash("sha256").update(credential).digest("hex");
}

export async function getSession(headers: Headers): Promise<{ user: { id: string } } | null> {
  const key = credentialKey(headers);
  if (!key) return auth.api.getSession({ headers });
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { user: { id: cached.userId } };
  }
  const pending = inflight.get(key);
  if (pending) return pending;
  const promise = auth.api
    .getSession({ headers })
    .then((session) => {
      if (session?.user?.id) {
        cache.set(key, { at: Date.now(), userId: session.user.id });
        return { user: { id: session.user.id } };
      }
      return null;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}
