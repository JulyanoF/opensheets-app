import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ok } from "@openmonetis/shared/api";
import {
  BankCardBillForTransactionSchema,
  BankCardBillQuerySchema,
  BankStatementEntryForTransactionSchema,
  BankStatementEntryQuerySchema,
  BankSyncMatchOptionsSchema,
  BankSyncResultSchema,
  BankSyncStatusSchema,
  ConfirmBankSyncMatchInputSchema,
  ConnectBankSyncInputSchema,
  NameBankSyncMatchInputSchema,
  OneOffBankSyncMatchInputSchema,
  SaveIncomeScheduleInputSchema,
  SetOwnTransfersVisibilityInputSchema,
  SyncBankSyncInputSchema,
} from "@openmonetis/validators/bank-sync";
import type { createBankSyncService } from "../services/bank-sync.service";
import type { ApiVariables } from "../types/context";
import { ErrorResponseSchema as ErrorSchema, validationHook } from "../utils/openapi";

type BankSyncService = ReturnType<typeof createBankSyncService>;
const errors = {
  400: { description: "Invalid request", content: { "application/json": { schema: ErrorSchema } } },
  401: {
    description: "Authentication required",
    content: { "application/json": { schema: ErrorSchema } },
  },
  404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
} as const;
const statusResponse = {
  200: {
    description: "Bank sync status",
    content: {
      "application/json": {
        schema: z.object({ data: BankSyncStatusSchema, error: z.null() }),
      },
    },
  },
  ...errors,
} as const;
const resultResponse = {
  200: {
    description: "Bank sync result",
    content: {
      "application/json": {
        schema: z.object({ data: BankSyncResultSchema, error: z.null() }),
      },
    },
  },
  ...errors,
} as const;
const cardBillResponse = {
  200: {
    description: "Card bill purchases for one card lançamento",
    content: {
      "application/json": {
        schema: z.object({ data: BankCardBillForTransactionSchema, error: z.null() }),
      },
    },
  },
  ...errors,
} as const;
const statementEntryResponse = {
  200: {
    description: "Bank statement entry behind one settled lançamento",
    content: {
      "application/json": {
        schema: z.object({ data: BankStatementEntryForTransactionSchema, error: z.null() }),
      },
    },
  },
  ...errors,
} as const;
const idParams = z.object({ id: z.string().uuid() });
const optionsResponse = {
  200: {
    description: "Existing entries selectable for a pending match",
    content: {
      "application/json": {
        schema: z.object({ data: BankSyncMatchOptionsSchema, error: z.null() }),
      },
    },
  },
  ...errors,
} as const;

export function createBankSyncRoute(service: BankSyncService) {
  const route = new OpenAPIHono<{ Variables: ApiVariables }>({ defaultHook: validationHook });

  route.openapi(
    createRoute({ method: "get", path: "/", tags: ["Bank sync"], responses: statusResponse }),
    async (c) => c.json(ok(await service.status(c.get("userId"), c.get("authUserId"))), 200),
  );
  route.openapi(
    createRoute({
      method: "get",
      path: "/card-bill",
      tags: ["Bank sync"],
      request: { query: BankCardBillQuerySchema },
      responses: cardBillResponse,
    }),
    async (c) => c.json(ok(await service.cardBill(c.get("userId"), c.req.valid("query"))), 200),
  );
  route.openapi(
    createRoute({
      method: "get",
      path: "/statement-entry",
      tags: ["Bank sync"],
      request: { query: BankStatementEntryQuerySchema },
      responses: statementEntryResponse,
    }),
    async (c) =>
      c.json(ok(await service.statementEntry(c.get("userId"), c.req.valid("query"))), 200),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/connect",
      tags: ["Bank sync"],
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: ConnectBankSyncInputSchema } },
        },
      },
      responses: resultResponse,
    }),
    async (c) =>
      c.json(
        ok(await service.connect(c.req.valid("json"), c.get("userId"), c.get("authUserId"))),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/sync",
      tags: ["Bank sync"],
      request: {
        body: {
          required: false,
          content: { "application/json": { schema: SyncBankSyncInputSchema } },
        },
      },
      responses: resultResponse,
    }),
    async (c) =>
      c.json(
        ok(await service.sync(c.get("userId"), c.req.valid("json")?.month, c.get("authUserId"))),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "get",
      path: "/matches/{id}/options",
      tags: ["Bank sync"],
      request: {
        params: idParams,
        query: z.object({ q: z.string().trim().max(160).optional() }),
      },
      responses: optionsResponse,
    }),
    async (c) =>
      c.json(
        ok(await service.options(c.req.valid("param").id, c.get("userId"), c.req.valid("query").q)),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/matches/{id}/confirm",
      tags: ["Bank sync"],
      request: {
        params: idParams,
        body: {
          required: true,
          content: { "application/json": { schema: ConfirmBankSyncMatchInputSchema } },
        },
      },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.confirm(
            c.req.valid("param").id,
            c.req.valid("json").candidateIds ??
              (c.req.valid("json").candidateId ? [c.req.valid("json").candidateId as string] : []),
            c.get("userId"),
            c.req.valid("json").splitAmounts,
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/matches/{id}/name",
      tags: ["Bank sync"],
      request: {
        params: idParams,
        body: {
          required: true,
          content: { "application/json": { schema: NameBankSyncMatchInputSchema } },
        },
      },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.confirmNamed(
            c.req.valid("param").id,
            c.req.valid("json").name,
            c.get("userId"),
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/matches/{id}/one-off",
      tags: ["Bank sync"],
      request: {
        params: idParams,
        body: {
          required: false,
          content: { "application/json": { schema: OneOffBankSyncMatchInputSchema } },
        },
      },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.confirmOneOff(
            c.req.valid("param").id,
            c.req.valid("json")?.groupName,
            c.get("userId"),
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/matches/{id}/ignore",
      tags: ["Bank sync"],
      request: { params: idParams },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(await service.ignore(c.req.valid("param").id, c.get("userId"), c.get("authUserId"))),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "post",
      path: "/income-schedules",
      tags: ["Bank sync"],
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: SaveIncomeScheduleInputSchema } },
        },
      },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.saveIncomeSchedule(
            c.req.valid("json"),
            c.get("userId"),
            undefined,
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "put",
      path: "/income-schedules/{id}",
      tags: ["Bank sync"],
      request: {
        params: idParams,
        body: {
          required: true,
          content: { "application/json": { schema: SaveIncomeScheduleInputSchema } },
        },
      },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.saveIncomeSchedule(
            c.req.valid("json"),
            c.get("userId"),
            c.req.valid("param").id,
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "delete",
      path: "/income-schedules/{id}",
      tags: ["Bank sync"],
      request: { params: idParams },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.deleteIncomeSchedule(
            c.req.valid("param").id,
            c.get("userId"),
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({
      method: "put",
      path: "/own-transfers-visibility",
      tags: ["Bank sync"],
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: SetOwnTransfersVisibilityInputSchema } },
        },
      },
      responses: statusResponse,
    }),
    async (c) =>
      c.json(
        ok(
          await service.setOwnTransfersVisibility(
            c.req.valid("json").visibility,
            c.get("userId"),
            c.get("authUserId"),
          ),
        ),
        200,
      ),
  );
  route.openapi(
    createRoute({ method: "delete", path: "/", tags: ["Bank sync"], responses: statusResponse }),
    async (c) => c.json(ok(await service.disconnect(c.get("userId"), c.get("authUserId"))), 200),
  );
  return route;
}
