import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ok } from "@openmonetis/shared/api";
import {
  CreatedSharedAccountInviteSchema,
  RedeemSharedAccountInviteInputSchema,
  SharedAccountStatusSchema,
  UnlinkSharedAccountInputSchema,
} from "@openmonetis/validators/shared-account";
import type { createSharedAccountInviteService } from "../services/shared-account-invite.service";
import type { ApiVariables } from "../types/context";
import { ErrorResponseSchema as ErrorSchema, validationHook } from "../utils/openapi";

type Service = ReturnType<typeof createSharedAccountInviteService>;
const errors = {
  400: { description: "Invalid request", content: { "application/json": { schema: ErrorSchema } } },
  401: {
    description: "Authentication required",
    content: { "application/json": { schema: ErrorSchema } },
  },
  409: { description: "Conflict", content: { "application/json": { schema: ErrorSchema } } },
} as const;
const status = {
  200: {
    description: "Shared account status",
    content: {
      "application/json": {
        schema: z.object({ data: SharedAccountStatusSchema, error: z.null() }),
      },
    },
  },
  ...errors,
} as const;
export function createSharedAccountRoute(service: Service) {
  const route = new OpenAPIHono<{ Variables: ApiVariables }>({ defaultHook: validationHook });
  route.openapi(
    createRoute({ method: "get", path: "/", tags: ["Shared account"], responses: status }),
    async (c) => c.json(ok(await service.status(c.get("authUserId"))), 200),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/invites",
      tags: ["Shared account"],
      responses: {
        200: {
          description: "Created invite",
          content: {
            "application/json": {
              schema: z.object({ data: CreatedSharedAccountInviteSchema, error: z.null() }),
            },
          },
        },
        ...errors,
      },
    }),
    async (c) => c.json(ok(await service.createInvite(c.get("authUserId"))), 200),
  );
  route.openapi(
    createRoute({
      method: "delete",
      path: "/invites",
      tags: ["Shared account"],
      responses: status,
    }),
    async (c) => c.json(ok(await service.revokeInvite(c.get("authUserId"))), 200),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/redeem",
      tags: ["Shared account"],
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: RedeemSharedAccountInviteInputSchema } },
        },
      },
      responses: status,
    }),
    async (c) =>
      c.json(ok(await service.redeem(c.get("authUserId"), c.req.valid("json").code)), 200),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/unlink",
      tags: ["Shared account"],
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: UnlinkSharedAccountInputSchema } },
        },
      },
      responses: status,
    }),
    async (c) =>
      c.json(ok(await service.unlink(c.get("authUserId"), c.req.valid("json").email)), 200),
  );
  route.openapi(
    createRoute({ method: "post", path: "/leave", tags: ["Shared account"], responses: status }),
    async (c) => c.json(ok(await service.leave(c.get("authUserId"))), 200),
  );
  return route;
}
