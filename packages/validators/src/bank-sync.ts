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
});
export type BankSyncCandidate = z.infer<typeof BankSyncCandidateSchema>;

export const BankSyncMatchSchema = z.object({
  id: z.string().uuid(),
  description: z.string(),
  amount: z.number(),
  date: z.string(),
  status: z.enum(["pending", "auto", "confirmed", "ignored"]),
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
});
export type BankCardExpense = z.infer<typeof BankCardExpenseSchema>;

/** One credit-card bill (fatura) with every purchase that composes it. */
export const BankCardBillSchema = z.object({
  cardName: z.string(),
  billKey: z.string(),
  dueDate: z.string().nullable(),
  total: z.number(),
  expenses: z.array(BankCardExpenseSchema),
});
export type BankCardBill = z.infer<typeof BankCardBillSchema>;

export const BankSyncStatusSchema = z.object({
  connected: z.boolean(),
  itemCount: z.number().int(),
  lastSyncAt: z.string().nullable(),
  lastError: z.string().nullable(),
  pending: z.array(BankSyncMatchSchema),
  recent: z.array(BankSyncMatchSchema),
  cardBills: z.array(BankCardBillSchema),
});
export type BankSyncStatus = z.infer<typeof BankSyncStatusSchema>;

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
});
export type BankSyncResult = z.infer<typeof BankSyncResultSchema>;

export const BankSyncMatchOptionsSchema = z.object({
  options: z.array(BankSyncCandidateSchema),
});
export type BankSyncMatchOptions = z.infer<typeof BankSyncMatchOptionsSchema>;

export const ConfirmBankSyncMatchInputSchema = z
  .object({ candidateId: z.string().min(1).max(300) })
  .openapi("ConfirmBankSyncMatchInput");
export type ConfirmBankSyncMatchInput = z.infer<typeof ConfirmBankSyncMatchInputSchema>;
