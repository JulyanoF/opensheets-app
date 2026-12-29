import { z } from "zod";

export const ConnectBankSyncInputSchema = z
  .object({
    clientId: z.string().trim().min(8).max(200),
    clientSecret: z.string().trim().min(8).max(500),
    itemIds: z.array(z.string().trim().min(8).max(200)).min(1).max(5),
  })
  .openapi("ConnectBankSyncInput");
export type ConnectBankSyncInput = z.infer<typeof ConnectBankSyncInputSchema>;

export const BankSyncCandidateSchema = z.object({
  id: z.string(),
  name: z.string(),
  amount: z.number(),
  dueDate: z.string().nullable(),
  purchaseDate: z.string(),
  kind: z.enum(["expense", "invoice", "transfer", "income"]).optional(),
  /** Sum already paid toward a card bill entry, when known. */
  settledAmount: z.number().nullable().optional(),
  /** Responsible person of the entry, when known. */
  personId: z.string().nullable().optional(),
  personName: z.string().nullable().optional(),
});
export type BankSyncCandidate = z.infer<typeof BankSyncCandidateSchema>;

export const BankSyncMatchSchema = z.object({
  id: z.string().uuid(),
  description: z.string(),
  amount: z.number(),
  date: z.string(),
  status: z.enum(["pending", "auto", "confirmed", "ignored"]),
  direction: z.enum(["debit", "credit"]).default("debit"),
  /** Origin bank/institution of the movement, when the provider reports it. */
  sourceBank: z.string().nullable().default(null),
  /** Transfer between accounts of the same holder, shown only when the user asked to see them. */
  ownTransfer: z.boolean().default(false),
  /** Card bill payment: "Nenhum desses" stays neutral instead of launching an entry. */
  cardBillPayment: z.boolean().default(false),
  /** Self-explanatory name from the description ("Padaria"), when explicit. */
  suggestedName: z.string().nullable().default(null),
  candidates: z.array(BankSyncCandidateSchema),
  matchedName: z.string().nullable(),
});
export type BankSyncMatch = z.infer<typeof BankSyncMatchSchema>;

export const BankCardExpenseSchema = z.object({
  id: z.string().uuid(),
  description: z.string(),
  amount: z.number(),
  date: z.string(),
  status: z.enum(["posted", "pending"]),
  installmentNumber: z.number().int().nullable(),
  totalInstallments: z.number().int().nullable(),
  /** Same establishment and amount in another bill cycle: likely subscription. */
  recurringSubscription: z.boolean().default(false),
});
export type BankCardExpense = z.infer<typeof BankCardExpenseSchema>;

/** One credit-card bill (fatura) with every purchase that composes it. */
export const BankCardBillSchema = z.object({
  cardName: z.string(),
  sourceBank: z.string().nullable().default(null),
  personId: z.string().uuid().nullable().default(null),
  billKey: z.string(),
  dueDate: z.string().nullable(),
  total: z.number(),
  expenses: z.array(BankCardExpenseSchema),
});
export type BankCardBill = z.infer<typeof BankCardBillSchema>;

/** One login's bank connection inside the shared account. */
export const BankSyncConnectionStatusSchema = z.object({
  /** Display name of the login that owns this connection. */
  name: z.string(),
  /** True for the authenticated login's own connection. */
  mine: z.boolean(),
  itemCount: z.number().int(),
  lastSyncAt: z.string().nullable(),
  lastError: z.string().nullable(),
});
export type BankSyncConnectionStatus = z.infer<typeof BankSyncConnectionStatusSchema>;

export const BankSyncStatusSchema = z.object({
  connected: z.boolean(),
  itemCount: z.number().int(),
  lastSyncAt: z.string().nullable(),
  lastError: z.string().nullable(),
  /** Every login connection feeding this account, each with its own state. */
  connections: z.array(BankSyncConnectionStatusSchema).default([]),
  /** The authenticated login's own connection; null when it has none yet. */
  myConnection: BankSyncConnectionStatusSchema.nullable().default(null),
  /**
   * Saved choice for transfers between the holder's own accounts in the
   * confirmation list; null = not chosen yet, ask on first appearance.
   */
  ownTransfersVisibility: z.enum(["hide", "show"]).nullable().default(null),
  /**
   * Own-account transfers waiting on that first choice (kept out of
   * `pending` until the user picks show or hide); 0 once chosen.
   */
  ownTransfersPendingCount: z.number().int().default(0),
  pending: z.array(BankSyncMatchSchema),
  recent: z.array(BankSyncMatchSchema),
  /** One-off groups (tags) with their all-time total, for the sync screen. */
  oneOffGroups: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        total: z.number(),
        count: z.number().int(),
      }),
    )
    .default([]),
  incomeSchedules: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      kind: z.enum(["salary", "thirteenth"]),
      ruleType: z.enum(["fixed_days", "business_day"]),
      days: z.array(z.number().int()),
      months: z.array(z.number().int()),
      expectedAmount: z.number().nullable(),
      personId: z.string().uuid().nullable(),
      nextExpectedDate: z.string().nullable(),
    }),
  ),
});
/** The card-bill lançamento the user opened; the API finds its fatura. */
export const BankCardBillQuerySchema = z.object({
  name: z.string().trim().min(1).max(160),
  period: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/),
  dueDate: z.iso.date().optional(),
  amount: z.coerce.number().nonnegative().optional(),
  personName: z.string().trim().max(160).optional(),
  personId: z.string().uuid().optional(),
  cardName: z.string().trim().max(160).optional(),
  accountName: z.string().trim().max(160).optional(),
});
export type BankCardBillQuery = z.infer<typeof BankCardBillQuerySchema>;

export const BankCardBillForTransactionSchema = z.object({
  bill: BankCardBillSchema.nullable(),
});
export type BankCardBillForTransaction = z.infer<typeof BankCardBillForTransactionSchema>;

/** The settled lançamento the user opened; the API finds its bank statement entry. */
export const BankStatementEntryQuerySchema = z.object({
  name: z.string().trim().min(1).max(160),
  amount: z.coerce.number().positive(),
  date: z.iso.date(),
});
export type BankStatementEntryQuery = z.infer<typeof BankStatementEntryQuerySchema>;

/** How the expense came in the bank statement, shown as observation in the lançamento. */
export const BankStatementEntryForTransactionSchema = z.object({
  entry: z
    .object({
      description: z.string(),
      amount: z.number(),
      date: z.string(),
      status: z.enum(["auto", "confirmed"]),
    })
    .nullable(),
});
export type BankStatementEntryForTransaction = z.infer<
  typeof BankStatementEntryForTransactionSchema
>;

export type BankIncomeSchedule = z.infer<typeof BankSyncStatusSchema>["incomeSchedules"][number];
export type BankSyncStatus = z.infer<typeof BankSyncStatusSchema>;

/** Show or hide transfers between the holder's own accounts in confirmations. */
export const SetOwnTransfersVisibilityInputSchema = z
  .object({
    visibility: z.enum(["hide", "show"]),
  })
  .openapi("SetOwnTransfersVisibilityInput");
export type SetOwnTransfersVisibilityInput = z.infer<typeof SetOwnTransfersVisibilityInputSchema>;

export const SyncBankSyncInputSchema = z
  .object({
    /** Manual re-read of one month (YYYY-MM); omitted = normal recent reading. */
    month: z
      .string()
      .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
      .optional(),
  })
  .openapi("SyncBankSyncInput");
export type SyncBankSyncInput = z.infer<typeof SyncBankSyncInputSchema>;

export const BankSyncResultSchema = z.object({
  read: z.number().int(),
  settled: z.number().int(),
  pending: z.number().int(),
  month: z.string().nullable(),
  cardExpenses: z.number().int(),
  /** Connections that failed this reading; the others still synced. */
  failedConnections: z.number().int().default(0),
});
export type BankSyncResult = z.infer<typeof BankSyncResultSchema>;

export const BankSyncMatchOptionsSchema = z.object({
  options: z.array(BankSyncCandidateSchema),
});
export type BankSyncMatchOptions = z.infer<typeof BankSyncMatchOptionsSchema>;

export const ConfirmBankSyncMatchInputSchema = z
  .object({
    candidateId: z.string().min(1).max(300).optional(),
    /** Split one credit across two expected paydays (advanced vacation pay). */
    candidateIds: z.array(z.string().min(1).max(300)).min(1).max(4).optional(),
    splitAmounts: z.array(z.number().positive().multipleOf(0.01)).max(4).optional(),
  })
  .refine((value) => value.candidateId || value.candidateIds?.length, {
    message: "candidateId or candidateIds is required",
  })
  .openapi("ConfirmBankSyncMatchInput");
export type ConfirmBankSyncMatchInput = z.infer<typeof ConfirmBankSyncMatchInputSchema>;

/** Register a new own name for a bank movement (for a recurring
 * card purchase without fixed dates); the description is learned so the next
 * occurrences already enter with that name. */
export const NameBankSyncMatchInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
  })
  .openapi("NameBankSyncMatchInput");
export type NameBankSyncMatchInput = z.infer<typeof NameBankSyncMatchInputSchema>;

/** Mark a pending movement as one-off ("avulso"), optionally in a named
 * group (a tag, e.g. a trip) whose entries sum together. One-off entries
 * never teach the description and never propagate. */
export const OneOffBankSyncMatchInputSchema = z
  .object({
    groupName: z.string().trim().min(1).max(80).nullable().optional(),
  })
  .openapi("OneOffBankSyncMatchInput");
export type OneOffBankSyncMatchInput = z.infer<typeof OneOffBankSyncMatchInputSchema>;

/** "Dias de pagamento": fixed days or nth business day. */
export const SaveIncomeScheduleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    kind: z.enum(["salary", "thirteenth"]).default("salary"),
    ruleType: z.enum(["fixed_days", "business_day"]),
    days: z.array(z.number().int().min(1).max(31)).min(1).max(4),
    months: z.array(z.number().int().min(1).max(12)).max(12).default([]),
    expectedAmount: z.number().positive().multipleOf(0.01).nullable().optional(),
    personId: z.string().uuid().nullable().optional(),
  })
  .refine((value) => value.ruleType !== "business_day" || value.days.length === 1, {
    message: "business_day takes a single nth day",
  })
  .refine((value) => value.ruleType !== "business_day" || (value.days[0] ?? 99) <= 23, {
    message: "business day must be between 1 and 23",
  })
  .openapi("SaveIncomeScheduleInput");
export type SaveIncomeScheduleInput = z.infer<typeof SaveIncomeScheduleInputSchema>;
