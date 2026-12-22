import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import type { ApiVariables } from "../types/context";
import { createRequireAuth } from "./auth";
import { createRequireDeviceToken } from "./device-auth";

const links = new Map([["member", "owner"]]);

async function resolveDataOwnerId(authUserId: string) {
  return links.get(authUserId) ?? authUserId;
}

function sessionFor(userId: string | null) {
  return async () => (userId ? { user: { id: userId } } : null);
}

function buildApp(userId: string | null) {
  const app = new Hono<{ Variables: ApiVariables }>();
  const requireAuth = createRequireAuth({ getSession: sessionFor(userId) });
  const requireSharedAuth = createRequireAuth({
    getSession: sessionFor(userId),
    resolveDataOwnerId,
  });
  const identity = (context: { get: (key: "userId" | "authUserId") => string }) => ({
    userId: context.get("userId"),
    authUserId: context.get("authUserId"),
  });
  app.use("/financial", requireSharedAuth);
  app.get("/financial", (context) => context.json(identity(context)));
  app.use("/personal", requireAuth);
  app.get("/personal", (context) => context.json(identity(context)));
  return app;
}

test("financial routes operate on the owner while keeping the member identity", async () => {
  const response = await buildApp("member").request("/financial");

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { userId: "owner", authUserId: "member" });
});

test("personal routes always act on the login itself", async () => {
  const response = await buildApp("member").request("/personal");

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { userId: "member", authUserId: "member" });
});

test("unlinked users are untouched on both kinds of route", async () => {
  const app = buildApp("stranger");

  assert.deepEqual(await (await app.request("/financial")).json(), {
    userId: "stranger",
    authUserId: "stranger",
  });
  assert.deepEqual(await (await app.request("/personal")).json(), {
    userId: "stranger",
    authUserId: "stranger",
  });
});

test("the owner keeps operating on their own data", async () => {
  const response = await buildApp("owner").request("/financial");

  assert.deepEqual(await response.json(), { userId: "owner", authUserId: "owner" });
});

test("unauthenticated requests are rejected before any resolution", async () => {
  const app = buildApp(null);

  assert.equal((await app.request("/financial")).status, 401);
  assert.equal((await app.request("/personal")).status, 401);
});

test("device tokens feed the shared account but keep the token owner identity", async () => {
  const app = new Hono<{ Variables: ApiVariables }>();
  app.use(
    "/inbox",
    createRequireDeviceToken(
      {
        async authenticate(token) {
          return token === "valid"
            ? {
                userId: "member",
                tokenId: "token-1",
                tokenName: "Phone",
                expiresAt: new Date("2030-01-01T00:00:00Z"),
              }
            : null;
        },
      },
      resolveDataOwnerId,
    ),
  );
  app.post("/inbox", (context) =>
    context.json({
      userId: context.get("userId"),
      authUserId: context.get("authUserId"),
      deviceTokenId: context.get("deviceTokenId"),
    }),
  );

  const accepted = await app.request("/inbox", {
    method: "POST",
    headers: { Authorization: "Bearer valid" },
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), {
    userId: "owner",
    authUserId: "member",
    deviceTokenId: "token-1",
  });

  const rejected = await app.request("/inbox", {
    method: "POST",
    headers: { Authorization: "Bearer invalid" },
  });
  assert.equal(rejected.status, 401);
});
