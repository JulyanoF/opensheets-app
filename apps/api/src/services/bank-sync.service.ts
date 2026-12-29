import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import {
  type BankPayrollCreditType,
  type BankSyncCandidateKind,
  bankDescriptionKeysMatch,
  bankPayrollCreditType,
  bankPayrollEvidenceMatches,
  bankReceiptDescriptionKey,
  bankSenderNameKey,
  bankSyncDescriptionKey,
  bankSyncEarlyToleranceDays,
  bankSyncLookbackDays,
  bankSyncToleranceDays,
  decideBankSyncMatch,
  type IncomeSchedule,
  type IncomeScheduleSlot,
  incomeScheduleExpectedDates,
  incomeScheduleSlots,
  incomeScheduleSplitRatio,
  isCardBillPayment,
  isOwnBankTransfer,
  isPayrollCredit,
  isThirteenthCredit,
  isVacationCredit,
  namedReceiptEvidenceMatches,
  neutralOwnTransferIds,
  type OwnTransfersVisibility,
  recurringCardSubscriptionIds,
  sameBankDescription,
  sameBankReceiptDescription,
  suggestBankEntryName,
} from "@openmonetis/domain/bank-sync";
import type {
  BankCardBill,
  BankCardBillQuery,
  BankStatementEntryQuery,
  BankSyncCandidate,
  BankSyncMatch,
  ConnectBankSyncInput,
  SaveIncomeScheduleInput,
} from "@openmonetis/validators/bank-sync";
import { badRequest, notFound } from "../utils/errors";

export type BankSyncConnectionRecord = {
  /** Data owner whose lançamentos this connection feeds. */
  userId: string;
  /** Authenticated login that owns these credentials. */
  authUserId: string;
  /** Login display name/email, for status and person attribution. */
  authName?: string | null;
  authEmail?: string | null;
  clientIdEncrypted: string;
  clientSecretEncrypted: string;
  itemIdsEncrypted: string[];
  lastSyncAt: Date | null;
  lastError: string | null;
  /** Show/hide own-account transfers in confirmations; null = not chosen yet. */
  ownTransfersVisibility: OwnTransfersVisibility | null;
};

export type BankSyncMatchRecord = {
  id: string;
  userId: string;
  externalId: string;
  description: string;
  amount: string;
  date: Date;
  status: string;
  direction: string;
  sourceBank: string | null;
  /** Person whose account the movement came from, when identified. */
  personId?: string | null;
  candidates: unknown[];
  matchedName: string | null;
};

export type IncomeScheduleRecord = {
  id: string;
  userId: string;
  name: string;
  kind: string;
  ruleType: string;
  days: number[];
  months: number[];
  expectedAmount: string | null;
  personId: string | null;
};

export type BankSyncRepository = {
  /** Every login connection feeding this data owner's account. */
  listConnections(userId: string): Promise<BankSyncConnectionRecord[]>;
  getConnection(userId: string, authUserId: string): Promise<BankSyncConnectionRecord | null>;
  upsertConnection(
    data: Omit<BankSyncConnectionRecord, "lastSyncAt" | "lastError" | "ownTransfersVisibility">,
  ): Promise<BankSyncConnectionRecord>;
  updateOwnTransfersVisibility(userId: string, visibility: OwnTransfersVisibility): Promise<void>;
  updateConnectionCredentials(
    userId: string,
    authUserId: string,
    data: Pick<
      BankSyncConnectionRecord,
      "clientIdEncrypted" | "clientSecretEncrypted" | "itemIdsEncrypted"
    >,
  ): Promise<void>;
  deleteConnection(userId: string, authUserId: string): Promise<void>;
  updateSyncState(
    userId: string,
    authUserId: string,
    state: { lastSyncAt?: Date; lastError: string | null },
  ): Promise<void>;
  listMatches(
    userId: string,
    statuses: readonly string[],
    limit: number,
  ): Promise<BankSyncMatchRecord[]>;
  /** Only rows the user resolved with the old "Nenhum desses" (manual ignore). */
  listUserIgnoredMatches?(
    userId: string,
    limit: number,
    offset?: number,
  ): Promise<BankSyncMatchRecord[]>;
  findMatch(userId: string, id: string): Promise<BankSyncMatchRecord | null>;
  /**
   * Atomically move a match out of `expectedStatus`; false when another
   * request already claimed it, so a double tap never creates two entries.
   */
  claimMatch?(
    userId: string,
    id: string,
    expectedStatus: string,
    data: { status: string; matchedName: string | null; candidates: unknown[] },
  ): Promise<boolean>;
  knownExternalIds(
    userId: string,
    externalIds: string[],
    reprocessPending?: boolean,
  ): Promise<Set<string>>;
  insertMatch(data: {
    userId: string;
    externalId: string;
    description: string;
    amount: string;
    date: Date;
    status: string;
    direction: string;
    sourceBank: string | null;
    personId: string | null;
    candidates: unknown[];
    matchedName: string | null;
  }): Promise<BankSyncMatchRecord | null>;
  listRules(userId: string): Promise<Array<{ descriptionKey: string; targetName: string }>>;
  upsertRule(userId: string, descriptionKey: string, targetName: string): Promise<void>;
  deleteRule(userId: string, descriptionKey: string): Promise<void>;
  /** Batch delete in one query; each round-trip is ~125ms in production. */
  deleteRules?(userId: string, descriptionKeys: string[]): Promise<void>;
  /**
   * Only the movements the user named themselves (description + name),
   * instead of hauling hundreds of settled rows to find them.
   */
  listNamedMatchDescriptions?(
    userId: string,
  ): Promise<Array<{ description: string; matchedName: string | null }>>;
  /** Resolved movements that can teach a named receipt's next occurrence. */
  listResolvedMatches?(userId: string, limit: number): Promise<BankSyncMatchRecord[]>;
  /** Backfill origin bank on already-known movements (pending list). */
  updateMatchSources?(
    userId: string,
    sources: Array<{
      externalId: string;
      sourceBank: string | null;
      personId?: string | null;
      senderKey?: string | null;
    }>,
  ): Promise<void>;
  updateMatch(
    userId: string,
    id: string,
    data: { status: string; matchedName?: string | null; candidates?: unknown[] },
  ): Promise<BankSyncMatchRecord | null>;
  /** Batch update in one query, for resolving many pendings at once. */
  updateMatches?(
    userId: string,
    updates: Array<{
      id: string;
      data: { status: string; matchedName: string | null; candidates: unknown[] };
    }>,
  ): Promise<void>;
  upsertCardExpenses(userId: string, expenses: BankCardExpenseInput[]): Promise<void>;
  listCardExpenses(userId: string, limit: number): Promise<BankCardExpenseRecord[]>;
  listIncomeSchedules(userId: string): Promise<IncomeScheduleRecord[]>;
  insertIncomeSchedule(data: Omit<IncomeScheduleRecord, "id">): Promise<IncomeScheduleRecord>;
  updateIncomeSchedule(
    userId: string,
    id: string,
    data: Omit<IncomeScheduleRecord, "id" | "userId">,
  ): Promise<IncomeScheduleRecord | null>;
  deleteIncomeSchedule(userId: string, id: string): Promise<boolean>;
};

export type BankCardExpenseInput = {
  externalId: string;
  cardName: string;
  sourceBank: string | null;
  personId: string | null;
  description: string;
  amount: string;
  date: Date;
  status: string;
  installmentNumber: number | null;
  totalInstallments: number | null;
  billKey: string;
  billDueDate: Date | null;
};

export type BankCardExpenseRecord = BankCardExpenseInput & { id: string; userId: string };

export type BankDebit = {
  externalId: string;
  description: string;
  /** Positive amount; direction says whether it left or entered the account. */
  amount: number;
  date: string;
  direction?: "debit" | "credit";
  /** Origin bank/institution name reported by the provider. */
  sourceBank?: string | null;
  /** Pluggy paymentData participants; used in memory only, never stored. */
  payer?: { name?: string | null; documentNumber?: string | null } | null;
  receiver?: { name?: string | null; documentNumber?: string | null } | null;
  /** Holder of the connected account; used in memory only, never stored. */
  accountOwner?: string | null;
  /** Person of the login whose connection read this movement, when known. */
  personId?: string | null;
};

export type BankCardExpense = {
  externalId: string;
  cardName: string;
  sourceBank?: string | null;
  /** Account holder reported by the provider; matched to a person, never stored raw. */
  ownerName?: string | null;
  /** Person of the login whose connection read this purchase, when known. */
  personId?: string | null;
  description: string;
  amount: number;
  date: string;
  status: "posted" | "pending";
  installmentNumber: number | null;
  totalInstallments: number | null;
  billKey: string;
  billDueDate: string | null;
};

export type BankSyncGateway = {
  listDebits(input: {
    clientId: string;
    clientSecret: string;
    itemIds: string[];
    dateFrom: string;
    dateTo?: string;
  }): Promise<{ debits: BankDebit[]; cardExpenses: BankCardExpense[] }>;
};

type Candidate = BankSyncCandidate & {
  recordId: string | null;
  recurringRuleId: string | null;
  kind: BankSyncCandidateKind;
  alreadySettled?: boolean;
  settledDate?: string | null;
  /** Expected payday from a "dias de pagamento" schedule; settling creates the income. */
  scheduleSlot?: IncomeScheduleSlot;
  /** Name the user registered for this bank description; settling creates the lançamento. */
  customName?: boolean;
  /** Description exactly as it came in the statement, for the created lançamento note. */
  statementDescription?: string;
  /** Compatible existing categories for a suggested establishment name. */
  categoryNames?: string[];
  parentCategoryNames?: string[];
  /** Account/card/institution names identifying a card bill entry. */
  identityNames?: string[];
  personId?: string | null;
  personName?: string | null;
  /** One-off group name (tag) chosen by the user; entry joins that group. */
  oneOffGroupName?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
};

export type BankSyncTransactions = {
  listUnpaid(userId: string, month?: string): Promise<Candidate[]>;
  settle(
    userId: string,
    candidate: Candidate,
    date: string,
    amount: number,
    sourceBank?: string | null,
  ): Promise<void>;
  /** Names of the account owners (people), to spot own-account transfers. */
  listOwnerNames?(userId: string): Promise<string[]>;
  listOwners?(
    userId: string,
  ): Promise<Array<{ id: string; name: string; email?: string | null; role?: string }>>;
  /** Existing expense category/subcategory names, for name suggestions. */
  listCategoryNames?(userId: string): Promise<string[]>;
  /** One-off groups (tags) with all-time totals, for the sync screen. */
  listOneOffGroups?(
    userId: string,
  ): Promise<Array<{ id: string; name: string; total: number; count: number }>>;
};

const pluggyBaseUrl = "https://api.pluggy.ai";

/** Provider JSON is untyped at runtime (a document number can be a number). */
function providerText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function providerParticipant(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const participant = value as { name?: unknown; documentNumber?: unknown };
  return {
    name: providerText(participant.name),
    documentNumber: providerText(participant.documentNumber),
  };
}
/**
 * matchedName marker written by the old "Nenhum desses": the movement was
 * manually resolved and made to disappear. It is distinct from every
 * automatic ignore (own transfer, card bill leg), so those rows can safely
 * be turned into statement-named lançamentos retroactively.
 */
export const bankSyncUserIgnoredName = "Ignorado pelo usuário";
/** candidates marker on a match created from a user-registered name, so later
 * occurrences of the same description auto-create with that name (recurring
 * purchase without fixed dates). Stored in the existing jsonb
 * candidates column, so no schema change is needed. */
const namedNewMarker = { namedNew: true } as const;
type NamedNewMarker = {
  namedNew: true;
  categoryId?: string | null;
  categoryName?: string | null;
  categoryNames?: string[];
  parentCategoryNames?: string[];
};
function namedMarkerFor(candidate?: {
  categoryId?: string | null;
  categoryName?: string | null;
  categoryNames?: string[];
  parentCategoryNames?: string[];
}): NamedNewMarker {
  return {
    namedNew: true,
    ...(candidate?.categoryId ? { categoryId: candidate.categoryId } : {}),
    ...(candidate?.categoryName ? { categoryName: candidate.categoryName } : {}),
    ...(candidate?.categoryNames?.length ? { categoryNames: candidate.categoryNames } : {}),
    ...(candidate?.parentCategoryNames?.length
      ? { parentCategoryNames: candidate.parentCategoryNames }
      : {}),
  };
}
function namedMarkerOf(match: BankSyncMatchRecord): NamedNewMarker | null {
  const found = match.candidates.find(
    (candidate) =>
      typeof candidate === "object" &&
      candidate !== null &&
      (candidate as { namedNew?: unknown }).namedNew === true,
  );
  return (found as NamedNewMarker | undefined) ?? null;
}
/**
 * Hashed sender identity for a receipt, stored in the candidates jsonb.
 * The provider's sender document is never stored, and the raw sender name
 * is not copied either — only an HMAC of its normalized name, so the next
 * receipt can prove it came from the same sender when the statement text
 * itself is generic ("PIX RECEBIDO 123456").
 */
function senderMarkerOf(match: BankSyncMatchRecord): string | null {
  const found = match.candidates.find(
    (candidate) =>
      typeof candidate === "object" &&
      candidate !== null &&
      typeof (candidate as { senderKey?: unknown }).senderKey === "string",
  ) as { senderKey: string } | undefined;
  return found?.senderKey ?? null;
}
/** matchedName marker: neutralized own-account transfer (not a user ignore). */
export const ownTransferMatchedName = "Transferência entre contas próprias";
/** candidates marker on a pending own-account transfer, so detection that
 * needed payer/receiver data at reading time survives in the stored row.
 * Same jsonb column as the named-new marker; stripped before presenting. */
const ownTransferMarker = { ownTransfer: true } as const;
/**
 * candidates marker on a match resolved with "Nenhum desses": it became its
 * own lançamento named after the statement description. Unlike a registered
 * name it teaches nothing — the next occurrence waits for confirmation again.
 */
const statementEntryMarker = { statementEntry: true } as const;
/** candidates marker on a match the user marked one-off ("avulso"): it
 * became its own lançamento, optionally in a named group (tag). Like
 * "Nenhum desses" it teaches nothing and propagates nowhere. */
const oneOffMarker = { oneOff: true } as const;

function isNamedNewMatch(match: BankSyncMatchRecord) {
  return match.candidates.some(
    (candidate) =>
      typeof candidate === "object" &&
      candidate !== null &&
      (candidate as { namedNew?: unknown }).namedNew === true,
  );
}

function isOwnTransferMatch(match: BankSyncMatchRecord) {
  return match.candidates.some(
    (candidate) =>
      typeof candidate === "object" &&
      candidate !== null &&
      (candidate as { ownTransfer?: unknown }).ownTransfer === true,
  );
}

function isMarkerCandidate(candidate: unknown) {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    ((candidate as { namedNew?: unknown }).namedNew === true ||
      (candidate as { ownTransfer?: unknown }).ownTransfer === true ||
      (candidate as { statementEntry?: unknown }).statementEntry === true ||
      (candidate as { oneOff?: unknown }).oneOff === true ||
      typeof (candidate as { senderKey?: unknown }).senderKey === "string")
  );
}

/**
 * Pending rows that are transfers between accounts of the same holder:
 * marked at reading time, or re-detected from the stored description for
 * rows synced before the marker (or the detection wording) existed.
 */
function detectOwnPendingIds(
  pendingMatches: readonly BankSyncMatchRecord[],
  ownerNames: readonly string[],
) {
  const neutral = neutralOwnTransferIds(
    pendingMatches.map((match) => ({
      externalId: match.externalId,
      amount: Math.abs(Number(match.amount)),
      date: toDateString(match.date),
      description: match.description,
      direction: match.direction === "credit" ? ("credit" as const) : ("debit" as const),
    })),
    ownerNames,
  );
  const ids = new Set<string>();
  for (const match of pendingMatches) {
    if (isOwnTransferMatch(match) || neutral.has(match.externalId)) ids.add(match.id);
  }
  return ids;
}

export const pluggyGateway: BankSyncGateway = {
  async listDebits({ clientId, clientSecret, itemIds, dateFrom, dateTo }) {
    const auth = await pluggyJson<{ apiKey: string }>("/auth", {
      method: "POST",
      body: JSON.stringify({ clientId, clientSecret }),
    });
    const headers = { "X-API-KEY": auth.apiKey };
    const debits: BankDebit[] = [];
    const cardExpenses: BankCardExpense[] = [];
    for (const itemId of itemIds) {
      // Origin bank: normally the item connector is the institution, but an
      // aggregator connector (MeuPluggy) is not a bank — then the account
      // itself names the institution.
      let connectorName: string | null = null;
      try {
        const item = await pluggyJson<{
          connector?: { name?: string | null } | null;
          connectorId?: number | string | null;
          connectorName?: string | null;
        }>(`/items/${encodeURIComponent(itemId)}`, { headers });
        connectorName = item.connector?.name?.trim() || item.connectorName?.trim() || null;
        if (!connectorName && item.connectorId != null) {
          const connector = await pluggyJson<{ name?: string | null }>(
            `/connectors/${encodeURIComponent(String(item.connectorId))}`,
            { headers },
          );
          connectorName = connector.name?.trim() || null;
        }
      } catch {
        // Origin is presentation; the statement reading must not fail for it.
      }
      const accounts = await pluggyJson<{
        results: Array<{
          id: string;
          type: string;
          name?: string | null;
          marketingName?: string | null;
          owner?: string | null;
          creditData?: { balanceDueDate?: string | null } | null;
        }>;
      }>(`/accounts?itemId=${encodeURIComponent(itemId)}`, { headers });
      for (const account of accounts.results) {
        if (account.type !== "BANK" && account.type !== "CREDIT") continue;
        // Bill due dates by billId, when the institution exposes bills.
        const billDueDates = new Map<string, string>();
        if (account.type === "CREDIT") {
          try {
            const bills = await pluggyJson<{
              results: Array<{ id: string; dueDate?: string | null }>;
            }>(`/bills?accountId=${encodeURIComponent(account.id)}&pageSize=24`, { headers });
            for (const bill of bills.results) {
              if (bill.dueDate) billDueDates.set(bill.id, bill.dueDate.slice(0, 10));
            }
          } catch {
            // Bills are a nicety for grouping; purchases still come through.
          }
        }
        const cardName = (account.marketingName ?? account.name ?? "Cartão de crédito").slice(
          0,
          160,
        );
        const sourceBank = institutionName(connectorName, account);
        // A fatura's purchases span the whole cycle before its due date, so
        // the card reading reaches further back than the bank statement
        // window; otherwise the closed fatura arrives cut in half.
        const accountDateFrom = account.type === "CREDIT" ? shiftDate(dateFrom, -75) : dateFrom;
        let path: string | null =
          `/v2/transactions?accountId=${encodeURIComponent(account.id)}&dateFrom=${accountDateFrom}` +
          (dateTo ? `&dateTo=${dateTo}` : "");
        while (path) {
          const page: {
            results: Array<{
              id: string;
              description: string | null;
              descriptionRaw?: string | null;
              amount: number;
              date: string;
              status?: string;
              paymentData?: {
                payer?: { name?: string | null; documentNumber?: string | null } | null;
                receiver?: { name?: string | null; documentNumber?: string | null } | null;
              } | null;
              creditCardMetadata?: {
                installmentNumber?: number | null;
                totalInstallments?: number | null;
                billId?: string | null;
              } | null;
            }>;
            next: string | null;
          } = await pluggyJson(path, { headers });
          for (const row of page.results) {
            if (row.amount === 0) continue;
            const description = (
              providerText(row.description) ??
              providerText(row.descriptionRaw) ??
              "Pagamento"
            ).slice(0, 500);
            if (account.type === "CREDIT") {
              // On a card, a positive amount is a purchase; negative is the
              // bill payment or a refund, which never enters as an expense.
              if (row.amount < 0) continue;
              const billId = row.creditCardMetadata?.billId ?? null;
              const pending = row.status === "PENDING";
              const purchaseDate = row.date.slice(0, 10);
              // Some institutions tag few or no
              // purchases with a billId. Stamping those with the next due
              // date (balanceDueDate) hid the closed fatura inside the open
              // one, so infer the cycle due date from the purchase date and
              // the card's due day instead.
              const inferredDueDate =
                (billId ? billDueDates.get(billId) : null) ??
                inferBillDueDate(
                  purchaseDate,
                  account.creditData?.balanceDueDate?.slice(0, 10) ?? null,
                );
              cardExpenses.push({
                externalId: row.id,
                cardName,
                sourceBank,
                ownerName: providerText(account.owner),
                description,
                amount: row.amount,
                date: purchaseDate,
                status: pending ? "pending" : "posted",
                installmentNumber: row.creditCardMetadata?.installmentNumber ?? null,
                totalInstallments: row.creditCardMetadata?.totalInstallments ?? null,
                billKey: billId
                  ? `${account.id}:bill-${billId}`
                  : inferredDueDate
                    ? `${account.id}:ciclo-${inferredDueDate}`
                    : `${account.id}:aberta`,
                billDueDate: inferredDueDate,
              });
              continue;
            }
            if (row.status === "PENDING") continue;
            // Internal investment movements are not bill payments.
            if (
              /resgate rdb|aplicacao rdb|rentab\.invest/i.test(providerText(row.description) ?? "")
            )
              continue;
            debits.push({
              externalId: row.id,
              description,
              amount: Math.abs(row.amount),
              date: row.date.slice(0, 10),
              direction: row.amount < 0 ? "debit" : "credit",
              sourceBank,
              payer: providerParticipant(row.paymentData?.payer),
              receiver: providerParticipant(row.paymentData?.receiver),
              accountOwner: providerText(account.owner),
            });
          }
          path = page.next ? `/v2/transactions${page.next}` : null;
        }
      }
    }
    return { debits, cardExpenses };
  },
};

/** The aggregator connector is not a bank and must never show as origin. */
function isAggregatorName(value: string | null | undefined): boolean {
  return /^(meu\s?pluggy|pluggy|open finance)$/i.test(value?.trim() ?? "");
}

/**
 * Display name for an origin institution: aggregators become null (unknown
 * origin, eligible for backfill) and long legal names collapse to the
 * institution people recognise.
 */
function cleanInstitutionName(value: string | null | undefined): string | null {
  const name = value?.trim();
  if (!name || isAggregatorName(name)) return null;
  if (/nu\s?pagamentos|nuconta/i.test(name)) return "Nubank";
  if (/banco digital next/i.test(name)) return "Next";
  return name
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*-\s*institui[cç][aã]o de pagamento.*$/i, "")
    .trim()
    .slice(0, 160);
}

/** Institution behind an account; aggregator connectors are never a bank. */
function institutionName(
  connectorName: string | null,
  account: { name?: string | null; marketingName?: string | null },
): string | null {
  const connector = cleanInstitutionName(connectorName);
  if (connector) return connector;
  for (const value of [account.marketingName, account.name]) {
    const name = value?.trim();
    if (!name) continue;
    const tokens = identityTokens(name);
    // Generic product names ("Conta Corrente", "Mastercard Black") do not
    // identify an institution; showing the aggregator would be worse.
    if (tokens.length) return cleanInstitutionName(name);
  }
  return null;
}

async function pluggyJson<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${pluggyBaseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw badRequest(
      response.status === 401 || response.status === 403
        ? "A Pluggy recusou as credenciais. Confira o Client ID e o Client Secret."
        : "Não foi possível ler o banco agora. Tente de novo em alguns minutos.",
      "BANK_SYNC_PROVIDER_ERROR",
    );
  }
  return (await response.json()) as T;
}

export function createBankSyncService(
  repository: BankSyncRepository,
  transactions: BankSyncTransactions,
  options: { secret: string; gateway?: BankSyncGateway; now?: () => Date },
) {
  const gateway = options.gateway ?? pluggyGateway;
  const now = options.now ?? (() => new Date());
  const key = createHash("sha256").update(options.secret).digest();
  // Legacy pending rows predate source_bank. Opening Integrations backfills
  // them from the provider once; the cooldown keeps a provider that reports
  // no institution from being called on every status read.
  const sourceBackfillAttempts = new Map<string, { signature: string; at: number }>();
  // Old "Nenhum desses" rows are converted once when the sync screen opens;
  // the cooldown keeps the remaining neutral exceptions (own transfers, card
  // bill legs) from costing a query on every status read.
  const legacyStatementEntryChecks = new Map<string, number>();
  // Month candidates (waiting lançamentos) cost ~15 queries through the
  // single-connection pool, and opening the pending list re-read them on
  // every status while a learned pending remained. Cache per instance for
  // a minute; any settlement through this service clears the user's
  // entries, and the per-call local map still prevents refetch mid-loop.
  const candidatesCache = new Map<string, { at: number; candidates: Candidate[] }>();
  const candidatesCacheTtlMs = 60_000;
  async function cachedCandidates(
    userId: string,
    month: string,
    local?: Map<string, Candidate[]>,
  ): Promise<Candidate[]> {
    if (local?.has(month)) return local.get(month) ?? [];
    const cacheKey = `${userId}|${month}`;
    const cached = candidatesCache.get(cacheKey);
    if (cached && now().getTime() - cached.at < candidatesCacheTtlMs) {
      local?.set(month, cached.candidates);
      return cached.candidates;
    }
    const candidates = await transactions.listUnpaid(userId, month);
    candidatesCache.set(cacheKey, { at: now().getTime(), candidates });
    local?.set(month, candidates);
    return candidates;
  }
  async function settleCandidate(
    userId: string,
    candidate: Candidate,
    date: string,
    amount: number,
    sourceBank?: string | null,
  ) {
    await transactions.settle(userId, candidate, date, amount, sourceBank);
    for (const cacheKey of candidatesCache.keys()) {
      if (cacheKey.startsWith(`${userId}|`)) candidatesCache.delete(cacheKey);
    }
  }

  function senderKeyForName(name: string | null | undefined): string | null {
    const normalized = bankSenderNameKey(name);
    if (!normalized) return null;
    return createHmac("sha256", key).update(normalized).digest("hex");
  }
  function senderKeyForDebit(debit: BankDebit): string | null {
    return debit.direction === "credit" ? senderKeyForName(debit.payer?.name) : null;
  }

  /** Name of a "Nenhum desses" lançamento: the statement description itself. */
  function statementEntryName(description: string) {
    return description.trim().slice(0, 160) || "Movimentação do extrato";
  }

  /**
   * Movements that must never become a lançamento of their own, even when
   * the user picks "Nenhum desses": an own-account transfer only changed
   * pockets and a card bill payment already lives in the card lançamento
   * (creating either would count the same money twice). Payroll credits are
   * not neutral — they become an isolated statement-named income, without
   * learning or propagation.
   */
  function neutralStatementException(
    match: BankSyncMatchRecord,
    ownerNames: readonly string[],
  ): string | null {
    if (
      isOwnTransferMatch(match) ||
      isOwnBankTransfer(
        {
          description: match.description,
          direction: match.direction === "credit" ? "credit" : "debit",
        },
        ownerNames,
      )
    ) {
      return ownTransferMatchedName;
    }
    if (isCardBillPayment(match.description)) return "Pagamento de fatura do cartão";
    return null;
  }

  async function claimMatch(
    userId: string,
    match: BankSyncMatchRecord,
    expectedStatus: string,
    data: { status: string; matchedName: string | null; candidates: unknown[] },
  ) {
    if (repository.claimMatch) {
      return repository.claimMatch(userId, match.id, expectedStatus, data);
    }
    const current = await repository.findMatch(userId, match.id);
    if (!current || current.status !== expectedStatus) return false;
    await repository.updateMatch(userId, match.id, data);
    return true;
  }

  /**
   * Create the já baixado/recebido lançamento for a movement resolved with
   * "Nenhum desses" (or an old manual ignore): real amount/date, origin
   * account and person, default category of its type and the exact
   * statement description in the note — the same creation path a
   * user-registered name uses, minus the learning.
   */
  async function settleStatementEntry(
    userId: string,
    match: BankSyncMatchRecord,
    owners?: Array<{ id: string; name: string }>,
    oneOffGroupName?: string | null,
  ) {
    const date = toDateString(match.date);
    const amount = Math.abs(Number(match.amount));
    const personName = match.personId
      ? ((owners ?? (await transactions.listOwners?.(userId)) ?? []).find(
          (owner) => owner.id === match.personId,
        )?.name ?? null)
      : null;
    await settleCandidate(
      userId,
      {
        id: `statement:${match.id}`,
        name: statementEntryName(match.description),
        amount,
        dueDate: date,
        purchaseDate: date,
        kind: match.direction === "credit" ? "income" : "expense",
        recordId: null,
        recurringRuleId: null,
        customName: true,
        statementDescription: match.description,
        personId: match.personId,
        personName,
        oneOffGroupName: oneOffGroupName ?? null,
      },
      date,
      amount,
      cleanInstitutionName(match.sourceBank),
    );
  }

  // AES-256-GCM with a random IV per value. The "v1." prefix marks ciphertext so
  // legacy plaintext rows (client ID / item IDs saved before encryption) can be
  // detected and re-encrypted on first read, without ever exposing the values.
  function encrypt(value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return `v1.${[iv, cipher.getAuthTag(), encrypted]
      .map((part) => part.toString("base64url"))
      .join(".")}`;
  }

  function isEncrypted(value: string) {
    return value.startsWith("v1.");
  }

  function decrypt(value: string) {
    const payload = isEncrypted(value) ? value.slice(3) : value;
    const [iv, tag, encrypted] = payload.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  }

  /** Legacy rows may hold plaintext; encrypted rows are decrypted. */
  function decryptOrLegacy(value: string) {
    return isEncrypted(value) ? decrypt(value) : value;
  }

  /**
   * Re-encrypt any legacy plaintext credential in place. Runs on status/sync so
   * existing connections migrate automatically with the server-side key.
   */
  async function ensureEncrypted(connection: BankSyncConnectionRecord) {
    const legacy =
      !isEncrypted(connection.clientIdEncrypted) ||
      !isEncrypted(connection.clientSecretEncrypted) ||
      connection.itemIdsEncrypted.some((itemId) => !isEncrypted(itemId));
    if (!legacy) return connection;
    const migrated = {
      ...connection,
      clientIdEncrypted: encrypt(decryptOrLegacy(connection.clientIdEncrypted)),
      // The secret was always encrypted (without prefix); normalize it too.
      clientSecretEncrypted: encrypt(decrypt(connection.clientSecretEncrypted)),
      itemIdsEncrypted: connection.itemIdsEncrypted.map((itemId) =>
        encrypt(decryptOrLegacy(itemId)),
      ),
    };
    await repository.updateConnectionCredentials(connection.userId, connection.authUserId, {
      clientIdEncrypted: migrated.clientIdEncrypted,
      clientSecretEncrypted: migrated.clientSecretEncrypted,
      itemIdsEncrypted: migrated.itemIdsEncrypted,
    });
    return migrated;
  }

  /** All login connections of the account, legacy credentials re-encrypted. */
  async function listConnections(userId: string) {
    const stored = await repository.listConnections(userId);
    const connections: BankSyncConnectionRecord[] = [];
    for (const connection of stored) connections.push(await ensureEncrypted(connection));
    return connections;
  }

  type OwnerPerson = { id: string; name: string; email?: string | null; role?: string };

  /**
   * The person a login connection belongs to: the login's email matched to a
   * person, the data owner's own login matched to the admin person, or a
   * unique name match. Movements read through that connection are that
   * person's, so suggestions never cross to the other person's lançamentos
   * even when the provider holder name is abbreviated.
   */
  function connectionPersonId(
    connection: BankSyncConnectionRecord,
    owners: readonly OwnerPerson[],
  ): string | null {
    const email = connection.authEmail?.trim().toLowerCase();
    if (email) {
      const byEmail = owners.filter((owner) => owner.email?.trim().toLowerCase() === email);
      if (byEmail.length === 1) return byEmail[0].id;
    }
    if (connection.authUserId === connection.userId) {
      const admin = owners.filter((owner) => owner.role === "admin");
      if (admin.length === 1) return admin[0].id;
    }
    return matchOwnerPersonId(connection.authName, owners);
  }

  function presentConnection(connection: BankSyncConnectionRecord, authUserId: string) {
    return {
      name: connection.authName?.trim() || "Conta conectada",
      mine: connection.authUserId === authUserId,
      itemCount: connection.itemIdsEncrypted.length,
      lastSyncAt: connection.lastSyncAt?.toISOString() ?? null,
      lastError: connection.lastError ?? null,
    };
  }

  function toSchedule(record: IncomeScheduleRecord): IncomeSchedule {
    return {
      id: record.id,
      name: record.name,
      kind: record.kind === "thirteenth" ? "thirteenth" : "salary",
      ruleType: record.ruleType === "business_day" ? "business_day" : "fixed_days",
      days: record.days,
      months: record.months,
      expectedAmount: record.expectedAmount === null ? null : Number(record.expectedAmount),
      personId: record.personId,
    };
  }

  function presentSchedule(record: IncomeScheduleRecord, today: string) {
    const schedule = toSchedule(record);
    const horizon = shiftDate(today, 400);
    const next =
      incomeScheduleExpectedDates(schedule, today, horizon).find((date) => date >= today) ?? null;
    return { ...schedule, nextExpectedDate: next };
  }

  /** Slot keys already paid by an earlier credit, from matched names "Nome · YYYY-MM-DD". */
  async function fulfilledSlotKeys(userId: string) {
    const done = await repository.listMatches(userId, ["auto", "confirmed"], 500);
    const keys = new Set<string>();
    for (const match of done) {
      for (const part of (match.matchedName ?? "").split(" + ")) {
        const found = part.match(/^(.*) · (\d{4}-\d{2}-\d{2})$/);
        if (found) keys.add(`${found[1]}|${found[2]}`);
      }
    }
    return keys;
  }

  /**
   * Expected-payday candidates for a credit, skipping slots already paid or
   * already created as a lançamento by hand.
   *
   * A payroll credit in a 13º parcel month often carries no "13" in the
   * statement description at all (just the payroll abbreviation), so in
   * November/December both kinds compete and the nearest expected date —
   * with the expected amount breaking ties — decides. On an exact salary
   * day the salary wins; off that day, inside the parcel window, the 13º
   * parcel wins. With no 13º schedule registered, that same off-day
   * payroll credit still creates the 13º income by itself instead of
   * waiting for manual linking.
   */
  function payrollTypeForName(name: string): BankPayrollCreditType | null {
    const type = bankPayrollCreditType(name);
    return type === "salary" || type === "advance" ? type : null;
  }

  function slotCandidates(
    schedules: IncomeScheduleRecord[],
    creditDate: string,
    description: string,
    amount: number,
    existing: Candidate[],
    fulfilled: Set<string>,
  ): Candidate[] {
    const explicitThirteenth = isThirteenthCredit(description);
    const payroll = isPayrollCredit(description);
    const payrollType = bankPayrollCreditType(description);
    const month = Number(creditDate.slice(5, 7));
    const day = Number(creditDate.slice(8, 10));
    const parcelWindow = month === 11 || (month === 12 && day <= 20);
    const all = schedules.map(toSchedule);
    const hasThirteenthSchedule = all.some((schedule) => schedule.kind === "thirteenth");
    // Only a generic payroll wording can be an unlabelled 13º parcel. A
    // credit that names itself salary or salary advance is that payment,
    // even in November/December.
    const kinds =
      explicitThirteenth || (payrollType === "payroll" && parcelWindow && hasThirteenthSchedule)
        ? null
        : ["salary"];
    const slots = incomeScheduleSlots(
      kinds ? all.filter((schedule) => kinds.includes(schedule.kind)) : all,
      creditDate,
    ).filter(
      (slot) =>
        !fulfilled.has(`${slot.name}|${slot.expectedDate}`) &&
        !existing.some(
          (candidate) =>
            candidate.kind === "income" &&
            normalizeSearch(candidate.name) === normalizeSearch(slot.name) &&
            (candidate.dueDate ?? candidate.purchaseDate) === slot.expectedDate,
        ),
    );
    const toCandidate = (slot: IncomeScheduleSlot): Candidate => ({
      id: `income-schedule:${slot.scheduleId}:${slot.expectedDate}`,
      name: slot.name,
      amount: slot.expectedAmount ?? 0,
      dueDate: slot.expectedDate,
      purchaseDate: slot.expectedDate,
      kind: "income" as const,
      recordId: null,
      recurringRuleId: null,
      scheduleSlot: slot,
      personId: slot.personId,
      ...categoryHintsForNamed(description, slot.name),
    });
    if (explicitThirteenth) {
      return slots.filter((slot) => slot.kind === "thirteenth").map(toCandidate);
    }
    if (!payroll || isVacationCredit(description)) {
      return slots.filter((slot) => slot.kind === "salary").map(toCandidate);
    }

    const distance = (slot: IncomeScheduleSlot) =>
      Math.abs(Math.round((Date.parse(slot.expectedDate) - Date.parse(creditDate)) / 86_400_000));
    const score = (slot: IncomeScheduleSlot) => {
      const expected = slot.expectedAmount;
      const amountPenalty =
        expected && expected > 0 ? Math.min(20, Math.abs(amount - expected) / expected) * 10 : 0;
      return distance(slot) + amountPenalty;
    };
    const allSalarySlots = slots.filter((slot) => slot.kind === "salary");
    // Salary and salary advance are separate payments with separate
    // expected days/amounts. When the description names one of them and a
    // schedule carries that name, only its slots compete — the other
    // payment's expected amount must not make this one look
    // bigger-than-usual or ambiguous. A single schedule covering both days
    // under one name keeps competing as before.
    const typedSlots =
      payrollType === "salary" || payrollType === "advance"
        ? allSalarySlots.filter((slot) => payrollTypeForName(slot.name) === payrollType)
        : [];
    const salarySlots = typedSlots.length ? typedSlots : allSalarySlots;
    const onSalaryDay = salarySlots.some((slot) => slot.expectedDate === creditDate);
    if (payrollType === "payroll" && parcelWindow && !onSalaryDay) {
      const thirteenthSlots = slots.filter((slot) => slot.kind === "thirteenth");
      if (thirteenthSlots.length) {
        const best = [...thirteenthSlots].sort((a, b) => score(a) - score(b))[0]!;
        const bestSalary = [...salarySlots].sort((a, b) => score(a) - score(b))[0];
        // Only an amount clearly matching the salary installment (and not
        // the parcel) keeps this as salary; otherwise the parcel wins.
        if (!bestSalary || score(best) <= score(bestSalary) + 5) return [toCandidate(best)];
        return [toCandidate(bestSalary)];
      }
      if (!hasThirteenthSchedule && salarySlots.length) {
        const expectedSalary = salarySlots.find(
          (slot) => slot.expectedAmount && slot.expectedAmount > 0,
        )?.expectedAmount;
        const biggerThanUsual =
          expectedSalary != null && amount > expectedSalary * incomeScheduleSplitRatio;
        if (!biggerThanUsual && !fulfilled.has(`13º salário|${creditDate}`)) {
          return [
            toCandidate({
              scheduleId: "thirteenth-inferred",
              name: "13º salário",
              kind: "thirteenth",
              expectedDate: creditDate,
              expectedAmount: null,
              personId: salarySlots[0]?.personId ?? null,
            }),
          ];
        }
      }
    }
    if (!salarySlots.length) return slots.map(toCandidate);
    // Nearest expected payday of the identified payment only: the
    // neighbouring salary/advance installment must not turn a clear
    // payroll credit into a manual choice, and discounts (net below the
    // expected gross) do not block it. A credit much bigger than its own
    // expected payday keeps the slots for the split offer; one whose
    // amount fits neither payday, or that sits between two paydays with
    // no type wording to separate them, keeps both as options instead of
    // guessing.
    const ranked = [...salarySlots].sort((a, b) => score(a) - score(b));
    const best = ranked[0]!;
    const expected = best.expectedAmount;
    if (expected && expected > 0 && amount > expected * incomeScheduleSplitRatio) {
      return salarySlots.map(toCandidate);
    }
    const ratio = expected && expected > 0 ? amount / expected : null;
    if (ratio !== null && (ratio < 0.5 || ratio > 1.25) && salarySlots.length > 1) {
      return salarySlots.map(toCandidate);
    }
    const runnerUp = ranked[1];
    if (
      runnerUp &&
      payrollType === "payroll" &&
      score(runnerUp) - score(best) <= 2 &&
      distance(runnerUp) - distance(best) <= 2
    ) {
      return salarySlots.map(toCandidate);
    }
    return [toCandidate(best)];
  }

  type ReceiptMovement = {
    description: string;
    amount: number;
    date: string;
    personId?: string | null;
    sourceBank?: string | null;
    senderKey?: string | null;
  };

  async function resolvedMatches(userId: string) {
    return repository.listResolvedMatches
      ? repository.listResolvedMatches(userId, 500)
      : repository.listMatches(userId, ["auto", "confirmed"], 500);
  }

  function evidenceTitle(match: BankSyncMatchRecord): string | null {
    const title = (match.matchedName ?? "").replace(/ · \d{4}-\d{2}-\d{2}$/, "").trim();
    if (
      !title ||
      title === bankSyncUserIgnoredName ||
      title === ownTransferMatchedName ||
      isThirteenthCredit(title) ||
      isThirteenthCredit(match.description) ||
      isVacationCredit(match.description) ||
      isCardBillPayment(match.description)
    )
      return null;
    return title;
  }

  /**
   * A resolved receipt teaches its next occurrence only when the user
   * actually named/linked it (confirmed, or auto-created from such a name).
   * "Nenhum desses" statement entries and automatic amount-only links teach
   * nothing.
   */
  function isReceiptEvidence(match: BankSyncMatchRecord) {
    return (
      match.direction === "credit" &&
      (match.status === "confirmed" || isNamedNewMatch(match)) &&
      !match.candidates.some(
        (candidate) =>
          typeof candidate === "object" &&
          candidate !== null &&
          (candidate as { statementEntry?: unknown }).statementEntry === true,
      ) &&
      !isOwnTransferMatch(match) &&
      evidenceTitle(match) !== null
    );
  }

  function receiptEvidenceMatches(prior: BankSyncMatchRecord, next: ReceiptMovement) {
    if (!isReceiptEvidence(prior)) return false;
    if (prior.personId && next.personId && prior.personId !== next.personId) return false;
    const priorBank = cleanInstitutionName(prior.sourceBank);
    const nextBank = cleanInstitutionName(next.sourceBank);
    if (priorBank && nextBank && normalizeSearch(priorBank) !== normalizeSearch(nextBank))
      return false;
    const priorSender = senderMarkerOf(prior);
    if (priorSender && next.senderKey && priorSender !== next.senderKey) return false;
    const sameSender = Boolean(priorSender && next.senderKey && priorSender === next.senderKey);
    const sameText = sameBankReceiptDescription(prior.description, next.description);
    // Sender plus text is the key. When the text itself is generic, only a
    // proven same sender counts; when the sender is unknown on one side,
    // the sender/text in the description must match.
    if (!sameText && !(sameSender && !bankReceiptDescriptionKey(next.description))) return false;
    if (priorSender && !next.senderKey && !bankReceiptDescriptionKey(next.description))
      return false;
    const priorType =
      bankPayrollCreditType(prior.description) ?? payrollTypeForName(evidenceTitle(prior) ?? "");
    const nextType = bankPayrollCreditType(next.description);
    if (nextType === "vacation" || isThirteenthCredit(next.description)) return false;
    const priorAmount = Math.abs(Number(prior.amount));
    const priorDate = toDateString(prior.date);
    if (priorType || nextType) {
      // Salary and advance never teach each other. A generic payroll
      // wording can only follow the title it was taught under when amount
      // and cycle date also fit; the caller checks competing titles.
      if (
        (priorType === "salary" || priorType === "advance") &&
        (nextType === "salary" || nextType === "advance") &&
        priorType !== nextType
      )
        return false;
      return bankPayrollEvidenceMatches(
        { amount: priorAmount, date: priorDate },
        { amount: next.amount, date: next.date },
      );
    }
    return namedReceiptEvidenceMatches(
      { amount: priorAmount, date: priorDate },
      { amount: next.amount, date: next.date },
    );
  }

  /**
   * The taught title for a receipt, when exactly one title fits the sender,
   * text, similar amount and cycle date. Two different titles fitting the
   * same movement is ambiguous and teaches nothing automatically.
   */
  function findReceiptEvidence(
    resolved: readonly BankSyncMatchRecord[],
    next: ReceiptMovement,
  ): { title: string; prior: BankSyncMatchRecord } | null {
    const matches = resolved.filter((prior) => receiptEvidenceMatches(prior, next));
    if (!matches.length) return null;
    const scored = matches
      .map((prior) => ({
        prior,
        title: evidenceTitle(prior)!,
        score:
          Math.abs(Math.abs(Number(prior.amount)) - next.amount) /
            Math.max(1, Math.abs(Number(prior.amount))) +
          Math.abs(Number(next.date.slice(8, 10)) - Number(toDateString(prior.date).slice(8, 10))) /
            100,
      }))
      .sort((a, b) => a.score - b.score);
    const best = scored[0]!;
    const competing = scored.find(
      (entry) => normalizeSearch(entry.title) !== normalizeSearch(best.title),
    );
    if (competing && competing.score - best.score <= 0.05) return null;
    return { title: best.title, prior: best.prior };
  }

  function evidenceCandidate(
    id: string,
    evidence: { title: string; prior: BankSyncMatchRecord },
    next: ReceiptMovement,
  ): Candidate {
    const marker = namedMarkerOf(evidence.prior);
    return {
      id,
      name: evidence.title,
      amount: next.amount,
      dueDate: next.date,
      purchaseDate: next.date,
      kind: "income",
      recordId: null,
      recurringRuleId: null,
      customName: true,
      statementDescription: next.description,
      ...(marker?.categoryId
        ? { categoryId: marker.categoryId, categoryName: marker.categoryName ?? null }
        : marker?.categoryNames?.length
          ? {
              categoryNames: marker.categoryNames,
              parentCategoryNames: marker.parentCategoryNames,
            }
          : categoryHintsForNamed(next.description, evidence.title)),
      personId: next.personId ?? evidence.prior.personId ?? null,
    };
  }

  /**
   * Clear payroll target among expected paydays and waiting income entries.
   * Description type (salary vs advance), expected date proximity and a
   * discount-tolerant amount range identify it; anything between two
   * paydays, or fitting neither amount, stays for confirmation.
   */
  function payrollTarget(
    schedules: IncomeScheduleRecord[],
    creditDate: string,
    description: string,
    amount: number,
    existing: Candidate[],
    fulfilled: Set<string>,
    personId?: string | null,
  ): { candidate: Candidate | null; options: Candidate[] } | null {
    const type = bankPayrollCreditType(description);
    if (!type || type === "vacation" || isThirteenthCredit(description)) return null;
    const slots = slotCandidates(schedules, creditDate, description, amount, existing, fulfilled);
    const waiting = forMovementPerson(existing, personId).filter(
      (candidate) =>
        candidate.kind === "income" &&
        !(candidate.alreadySettled && candidate.settledAmount != null),
    );
    const pool = [
      ...waiting,
      ...slots.filter(
        (slot) =>
          !waiting.some(
            (candidate) =>
              normalizeSearch(candidate.name) === normalizeSearch(slot.name) &&
              Math.abs(
                Math.round(
                  (Date.parse(candidate.dueDate ?? candidate.purchaseDate) -
                    Date.parse(slot.dueDate ?? slot.purchaseDate)) /
                    86_400_000,
                ),
              ) <= 5,
          ),
      ),
    ];
    const scored = pool
      .map((candidate) => {
        const candidateType = payrollTypeForName(candidate.name);
        const due = candidate.dueDate ?? candidate.purchaseDate;
        const distance = Math.abs(
          Math.round((Date.parse(due) - Date.parse(creditDate)) / 86_400_000),
        );
        const expected = Math.abs(candidate.amount);
        const ratio = expected > 1 ? amount / expected : null;
        const typeConflict =
          (type === "salary" || type === "advance") &&
          candidateType !== null &&
          candidateType !== type;
        const plausible =
          !typeConflict && distance <= 7 && (ratio === null || (ratio >= 0.5 && ratio <= 1.25));
        const score =
          distance +
          (ratio === null ? 0 : Math.min(20, Math.abs(amount - expected) / expected) * 10) +
          (candidateType === null && type !== "payroll" ? 3 : 0);
        return { candidate, distance, ratio, plausible, score };
      })
      .sort((a, b) => a.score - b.score);
    const options = scored.slice(0, 5).map((entry) => entry.candidate);
    const plausible = scored.filter((entry) => entry.plausible);
    if (!plausible.length) return { candidate: null, options };
    const best = plausible[0]!;
    const runnerUp = plausible[1];
    if (runnerUp && runnerUp.score - best.score <= 2) return { candidate: null, options };
    return { candidate: best.candidate, options };
  }

  /**
   * Description keys the user named themselves; next occurrences auto-create.
   * Payroll credits never qualify: the same statement wording carries the
   * salary, the 13º parcels and vacation pay, so auto-creating the next
   * occurrence under a name taught by one of them (say, the 13º) would
   * hijack the following salary payment.
   */
  async function namedDescriptionKeys(userId: string) {
    const named = repository.listNamedMatchDescriptions
      ? await repository.listNamedMatchDescriptions(userId)
      : (await repository.listMatches(userId, ["auto", "confirmed"], 500)).filter(isNamedNewMatch);
    return new Set(
      named
        .filter(
          (match) =>
            !isPayrollCredit(match.description) && !isThirteenthCredit(match.matchedName ?? ""),
        )
        .map((match) => bankSyncDescriptionKey(match.description)),
    );
  }

  /** Batch match updates: one query instead of a round-trip per pending. */
  async function updateMatchesBatch(
    userId: string,
    updates: Array<{
      id: string;
      data: { status: string; matchedName: string | null; candidates: unknown[] };
    }>,
  ) {
    if (!updates.length) return;
    if (repository.updateMatches) {
      await repository.updateMatches(userId, updates);
      return;
    }
    for (const update of updates) await repository.updateMatch(userId, update.id, update.data);
  }

  /**
   * Learned target for a description, tolerating wording variants of the
   * same establishment (operation prefix, corporate suffix, trailing city)
   * and keys stored before the establishment key existed.
   */
  function learnedRuleFor(
    rules: Map<string, string>,
    description: string,
    direction?: string,
    senderKey?: string | null,
  ) {
    if (direction === "credit") {
      if (senderKey) {
        const bySender = rules.get(`sender:${senderKey}`);
        if (bySender) return bySender;
      }
      const receiptKey = bankReceiptDescriptionKey(description);
      if (receiptKey) {
        const exact = rules.get(receiptKey);
        if (exact) return exact;
        for (const [storedKey, targetName] of rules) {
          if (storedKey.startsWith("sender:")) continue;
          if (sameBankReceiptDescription(storedKey, description)) return targetName;
        }
      }
    }
    const key = bankSyncDescriptionKey(description);
    const exact = rules.get(key);
    if (exact) return exact;
    for (const [storedKey, targetName] of rules) {
      if (storedKey.startsWith("sender:")) continue;
      if (bankDescriptionKeysMatch(storedKey, key)) return targetName;
    }
    return undefined;
  }

  function learnedRuleKeyFor(match: BankSyncMatchRecord) {
    if (match.direction === "credit") {
      const receiptKey = bankReceiptDescriptionKey(match.description);
      if (receiptKey) return receiptKey;
      const senderKey = senderMarkerOf(match);
      if (senderKey) return `sender:${senderKey}`;
    }
    return bankSyncDescriptionKey(match.description);
  }

  /** Remove every learned rule for this establishment, legacy keys included. */
  async function deleteLearnedRules(
    userId: string,
    description: string,
    knownRules?: Map<string, string>,
    senderKey?: string | null,
  ) {
    await deleteLearnedRulesFor(userId, [description], knownRules, senderKey);
  }

  /**
   * Same, for many descriptions at once: one rules read and one batch
   * delete, instead of re-listing and deleting per movement.
   */
  async function deleteLearnedRulesFor(
    userId: string,
    descriptions: string[],
    knownRules?: Map<string, string>,
    senderKey?: string | null,
  ) {
    if (!descriptions.length && !senderKey) return;
    const keys = descriptions.flatMap((description) => [
      bankSyncDescriptionKey(description),
      bankReceiptDescriptionKey(description),
    ]);
    const stored = knownRules
      ? [...knownRules.keys()]
      : (await repository.listRules(userId)).map((rule) => rule.descriptionKey);
    const doomed = new Set(keys.filter(Boolean));
    if (senderKey) doomed.add(`sender:${senderKey}`);
    for (const storedKey of stored) {
      if (storedKey.startsWith("sender:")) continue;
      if (
        keys.some((key) => key && bankDescriptionKeysMatch(storedKey, key)) ||
        descriptions.some((description) => sameBankReceiptDescription(storedKey, description))
      )
        doomed.add(storedKey);
    }
    if (repository.deleteRules) {
      await repository.deleteRules(userId, [...doomed]);
    } else {
      for (const key of doomed) await repository.deleteRule(userId, key);
    }
    if (knownRules) for (const key of doomed) knownRules.delete(key);
  }

  async function status(userId: string, authUserId: string = userId) {
    // One pending read serves both the displayed window (newest 50) and the
    // resolution phases below (up to 500). Each query is a ~125ms
    // round-trip serialized through the single-connection pool, so this
    // screen must not re-list the same rows phase after phase, and must
    // never call the provider for rows nobody is looking at.
    const [connections, initialPending, initialRecent, schedules] = await Promise.all([
      listConnections(userId),
      repository.listMatches(userId, ["pending"], 500),
      repository.listMatches(userId, ["auto", "confirmed"], 10),
      repository.listIncomeSchedules(userId),
    ]);
    const connection = connections[0] ?? null;
    let allPending = initialPending;
    let recent = initialRecent;
    const resolvedRecent: BankSyncMatchRecord[] = [];
    const displayPending = () => allPending.slice(0, 50);
    // Retroactive "Nenhum desses": rows resolved with the old semantics
    // carry the manual-ignore marker, distinct from every automatic ignore,
    // so they can safely become statement-named lançamentos now instead of
    // staying invisible. Neutral exceptions (own transfers, card bill legs)
    // keep the marker and never become entries. Every eligible row converts
    // on this one opening — reads page internally in batches, so a backlog
    // larger than one page is never left for a later opening.
    let legacyStatementEntries: BankSyncMatchRecord[] = [];
    const legacyCheckAt = legacyStatementEntryChecks.get(userId);
    if (!legacyCheckAt || now().getTime() - legacyCheckAt > 10 * 60_000) {
      try {
        const legacy: BankSyncMatchRecord[] = [];
        if (repository.listUserIgnoredMatches) {
          const pageSize = 500;
          for (let offset = 0; ; offset += pageSize) {
            const page = await repository.listUserIgnoredMatches(userId, pageSize, offset);
            legacy.push(...page);
            if (page.length < pageSize) break;
          }
        } else {
          legacy.push(
            ...(await repository.listMatches(userId, ["ignored"], 500)).filter(
              (match) => match.matchedName === bankSyncUserIgnoredName,
            ),
          );
        }
        if (legacy.length) {
          const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
          legacyStatementEntries = legacy.filter(
            (match) => !neutralStatementException(match, ownerNames),
          );
        }
        legacyStatementEntryChecks.set(userId, now().getTime());
      } catch {
        // Retroactive conversion must never break the sync screen.
        legacyStatementEntryChecks.set(userId, now().getTime());
      }
    }
    // Rows synced before the institution was resolved stored the aggregator
    // name itself as origin; that is missing data, not a bank. Backfill
    // only what is on screen (displayed pending + recent): a provider call
    // triggered by an invisible older row made opening this screen take
    // seconds, and that row backfills when it reaches the display window.
    const missingSource = [...displayPending(), ...recent, ...legacyStatementEntries].filter(
      (match) =>
        !cleanInstitutionName(match.sourceBank) ||
        !match.personId ||
        (match.direction === "credit" &&
          match.status === "pending" &&
          !senderMarkerOf(match) &&
          !bankReceiptDescriptionKey(match.description)),
    );
    if (connection && missingSource.length && repository.updateMatchSources) {
      const signature = missingSource
        .map((match) => match.externalId)
        .sort()
        .join(",");
      const attempt = sourceBackfillAttempts.get(userId);
      const cooldownMs = 10 * 60_000;
      // Time-only cooldown: rows the provider cannot fill keep the display
      // window shifting, and a signature-based retry called the provider
      // again on nearly every open.
      if (!attempt || now().getTime() - attempt.at > cooldownMs) {
        sourceBackfillAttempts.set(userId, { signature, at: now().getTime() });
        try {
          const oldest = missingSource.map((match) => toDateString(match.date)).sort()[0];
          const missingIds = new Set(missingSource.map((match) => match.externalId));
          const owners = (await transactions.listOwners?.(userId)) ?? [];
          const sources: Array<{
            externalId: string;
            sourceBank: string | null;
            personId: string | null;
            senderKey: string | null;
          }> = [];
          const filledIds = new Set<string>();
          for (const loginConnection of connections) {
            if (filledIds.size >= missingIds.size) break;
            try {
              const read = await gateway.listDebits({
                clientId: decrypt(loginConnection.clientIdEncrypted),
                clientSecret: decrypt(loginConnection.clientSecretEncrypted),
                itemIds: loginConnection.itemIdsEncrypted.map((itemId) => decrypt(itemId)),
                dateFrom: oldest,
                dateTo: toDateString(now()),
              });
              const loginPersonId = connectionPersonId(loginConnection, owners);
              for (const debit of read.debits) {
                if (!missingIds.has(debit.externalId) || filledIds.has(debit.externalId)) {
                  continue;
                }
                const sourceBank = cleanInstitutionName(debit.sourceBank);
                const personId = loginPersonId ?? matchOwnerPersonId(debit.accountOwner, owners);
                const senderKey = senderKeyForDebit(debit);
                if (sourceBank || personId || senderKey) {
                  sources.push({ externalId: debit.externalId, sourceBank, personId, senderKey });
                  filledIds.add(debit.externalId);
                }
              }
            } catch {
              // One login connection failing must not block the other's
              // backfill, nor the sync screen.
            }
          }
          if (sources.length) {
            await repository.updateMatchSources(userId, sources);
            const byExternalId = new Map(sources.map((source) => [source.externalId, source]));
            const senderUpdates: Array<{
              id: string;
              data: { status: string; matchedName: string | null; candidates: unknown[] };
            }> = [];
            for (const match of [...allPending, ...recent, ...legacyStatementEntries]) {
              const source = byExternalId.get(match.externalId);
              if (source) {
                if (source.sourceBank) match.sourceBank = source.sourceBank;
                if (source.personId) match.personId = source.personId;
                if (source.senderKey && !senderMarkerOf(match)) {
                  match.candidates = [...match.candidates, { senderKey: source.senderKey }];
                  if (match.status === "pending") {
                    senderUpdates.push({
                      id: match.id,
                      data: {
                        status: match.status,
                        matchedName: match.matchedName,
                        candidates: match.candidates,
                      },
                    });
                  }
                }
              }
            }
            await updateMatchesBatch(userId, senderUpdates);
          }
        } catch {
          // Presentation backfill must never break the Integrations screen;
          // the next statement reading still stamps the origin bank.
        }
      }
    }
    if (legacyStatementEntries.length) {
      const owners = (await transactions.listOwners?.(userId)) ?? [];
      const converted: BankSyncMatchRecord[] = [];
      // Internal batches only: every eligible row converts in this opening,
      // sequentially, so a large backlog neither races itself into
      // duplicates nor fires unbounded parallel writes through the pool.
      for (let start = 0; start < legacyStatementEntries.length; start += 50) {
        for (const match of legacyStatementEntries.slice(start, start + 50)) {
          const name = statementEntryName(match.description);
          const originalCandidates = match.candidates;
          const claimed = await claimMatch(userId, match, "ignored", {
            status: "confirmed",
            matchedName: name,
            candidates: [statementEntryMarker],
          });
          if (!claimed) continue;
          try {
            await settleStatementEntry(userId, match, owners);
            converted.push(match);
            resolvedRecent.push({
              ...match,
              status: "confirmed",
              matchedName: name,
              candidates: [statementEntryMarker],
            });
          } catch {
            // Creation refused: restore the manual-ignore marker so a later
            // opening can retry instead of losing the movement.
            await repository.updateMatch(userId, match.id, {
              status: "ignored",
              matchedName: bankSyncUserIgnoredName,
              candidates: originalCandidates,
            });
          }
        }
      }
      if (converted.length) {
        await deleteLearnedRulesFor(
          userId,
          converted.map((match) => match.description),
        );
      }
    }
    // Transfers between accounts of the same holder follow the saved
    // choice: "hide" clears them from "aguardando confirmação" when the
    // sync screen opens (rows synced before the detection covered their
    // wording, or outside the reading window, included), "show" lists them
    // like any other pending, and no choice yet keeps them out of the list
    // and asks — the first appearance is never decided silently.
    const ownTransfersVisibility =
      connections.find((entry) => entry.ownTransfersVisibility)?.ownTransfersVisibility ?? null;
    let ownPendingIds = new Set<string>();
    let ownTransfersPendingCount = 0;
    if (connection && (allPending.length || ownTransfersVisibility === null)) {
      try {
        const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
        ownPendingIds = detectOwnPendingIds(allPending, ownerNames);
        if (ownTransfersVisibility === "hide" && ownPendingIds.size) {
          const hidden = allPending.filter((match) => ownPendingIds.has(match.id));
          await updateMatchesBatch(
            userId,
            hidden.map((match) => ({
              id: match.id,
              data: {
                status: "ignored",
                matchedName: ownTransferMatchedName,
                candidates: [],
              },
            })),
          );
          await deleteLearnedRulesFor(
            userId,
            hidden.map((match) => match.description),
          );
          allPending = allPending.filter((match) => !ownPendingIds.has(match.id));
          ownPendingIds = new Set();
        } else if (ownTransfersVisibility === null) {
          // Rows an earlier version already neutralized before asking still
          // count as the first appearance, inside the reading window, so
          // the question is asked instead of the transfers just vanishing.
          const since = shiftDate(toDateString(now()), -bankSyncLookbackDays);
          const neutralized = (await repository.listMatches(userId, ["ignored"], 500)).filter(
            (match) =>
              match.matchedName === ownTransferMatchedName && toDateString(match.date) >= since,
          );
          ownTransfersPendingCount = ownPendingIds.size + neutralized.length;
        }
      } catch {
        // This must never break the sync screen; the next statement
        // reading still applies the saved choice to own-account transfers.
        ownPendingIds = new Set();
        ownTransfersPendingCount = 0;
      }
    }
    // Learned rules and month candidates are shared by the two resolution
    // phases below; fetching either twice was pure round-trip waste.
    const candidatesByMonth = new Map<string, Candidate[]>();
    const candidatesForMonth = (month: string) =>
      cachedCandidates(userId, month, candidatesByMonth);
    let rules: Map<string, string> | null = null;
    const loadRules = async () => {
      if (!rules) {
        rules = new Map(
          (await repository.listRules(userId)).map((rule) => [
            rule.descriptionKey,
            rule.targetName,
          ]),
        );
      }
      return rules;
    };
    // A pending card bill payment must not sit in "aguardando confirmação"
    // until the movement happens to reappear in a statement reading (it may
    // already be outside the lookback window). Opening Integrations
    // re-decides it from the stored row: identifiable bills settle by
    // themselves, the credit leg is neutral, and a still-ambiguous one at
    // least gets fresh card options instead of stale suggestions.
    if (connection && displayPending().some((match) => isCardBillPayment(match.description))) {
      try {
        const loadedRules = await loadRules();
        const updates: Array<{
          id: string;
          data: { status: string; matchedName: string | null; candidates: unknown[] };
        }> = [];
        const resolvedIds = new Set<string>();
        for (const match of displayPending()) {
          if (!isCardBillPayment(match.description)) continue;
          if (match.direction === "credit") {
            updates.push({
              id: match.id,
              data: {
                status: "ignored",
                matchedName: "Pagamento de fatura do cartão",
                candidates: match.candidates,
              },
            });
            resolvedIds.add(match.id);
            continue;
          }
          const date = toDateString(match.date);
          const decision = decideBankSyncMatch(
            {
              amount: Math.abs(Number(match.amount)),
              date,
              description: match.description,
              direction: "debit",
              sourceBank: cleanInstitutionName(match.sourceBank),
            },
            forMovementPerson(await candidatesForMonth(date.slice(0, 7)), match.personId),
            loadedRules.get(bankSyncDescriptionKey(match.description)),
          );
          if (decision.automatic && decision.suggested) {
            try {
              await settleCandidate(
                userId,
                decision.suggested,
                date,
                Math.abs(Number(match.amount)),
                cleanInstitutionName(match.sourceBank),
              );
            } catch {
              continue;
            }
            if (canLearnBankDescription(match.description, decision.suggested.name)) {
              await repository.upsertRule(
                userId,
                bankSyncDescriptionKey(match.description),
                decision.suggested.name,
              );
              loadedRules.set(bankSyncDescriptionKey(match.description), decision.suggested.name);
            } else {
              await deleteLearnedRules(userId, match.description, loadedRules);
            }
            updates.push({
              id: match.id,
              data: {
                status: "auto",
                matchedName: matchedLabel(decision.suggested),
                candidates: [],
              },
            });
            resolvedIds.add(match.id);
            resolvedRecent.push({
              ...match,
              status: "auto",
              matchedName: matchedLabel(decision.suggested),
              candidates: [],
            });
          } else if (decision.candidates.length) {
            const candidates = decision.candidates.slice(0, 5).map(publicCandidate);
            updates.push({
              id: match.id,
              data: { status: "pending", matchedName: match.matchedName, candidates },
            });
            match.candidates = candidates;
          }
        }
        await updateMatchesBatch(userId, updates);
        if (resolvedIds.size) allPending = allPending.filter((match) => !resolvedIds.has(match.id));
      } catch {
        // Re-deciding must never break the Integrations screen; the next
        // statement reading still reprocesses the pending bill payment.
      }
    }
    // A pending movement whose establishment/receipt the user already
    // named or linked must not wait for another manual tap just because
    // propagation missed it (wording variant, a document/code number that
    // changes per movement, a legacy learned key, or a settlement refused
    // at confirmation time): opening the sync screen resolves it like a
    // fresh occurrence would on the next reading — into the same-named
    // lançamento still waiting when one exists, or auto-created under the
    // taught title. Receipts need sender+text evidence with a similar
    // amount/cycle date; salary and salary advance resolve by their own
    // expected payday, discounts included. Ambiguous payroll stays pending.
    if (connection && allPending.length) {
      try {
        const loadedRules = await loadRules();
        let namedKeys: Set<string> | null = null;
        let resolved: BankSyncMatchRecord[] | null = null;
        let fulfilled: Set<string> | null = null;
        const updates: Array<{
          id: string;
          data: { status: string; matchedName: string | null; candidates: unknown[] };
        }> = [];
        const resolvedIds = new Set<string>();
        for (const match of allPending) {
          if (ownPendingIds.has(match.id)) continue;
          if (isCardBillPayment(match.description)) continue;
          const date = toDateString(match.date);
          const amount = Math.abs(Number(match.amount));
          const senderKey = senderMarkerOf(match);
          const senderCandidates = senderKey ? [{ senderKey }] : [];
          if (match.direction === "credit") {
            const next: ReceiptMovement = {
              description: match.description,
              amount,
              date,
              personId: match.personId,
              sourceBank: match.sourceBank,
              senderKey,
            };
            const candidates = await candidatesForMonth(date.slice(0, 7));
            fulfilled ??= await fulfilledSlotKeys(userId);
            const payroll = payrollTarget(
              schedules,
              date,
              match.description,
              amount,
              candidates,
              fulfilled,
              match.personId,
            );
            if (payroll?.candidate) {
              try {
                await settleCandidate(
                  userId,
                  payroll.candidate,
                  date,
                  amount,
                  cleanInstitutionName(match.sourceBank),
                );
              } catch {
                continue;
              }
              const marker = namedMarkerFor(payroll.candidate);
              updates.push({
                id: match.id,
                data: {
                  status: "auto",
                  matchedName: matchedLabel(payroll.candidate),
                  candidates: [marker, ...senderCandidates],
                },
              });
              resolvedIds.add(match.id);
              resolvedRecent.push({
                ...match,
                status: "auto",
                matchedName: matchedLabel(payroll.candidate),
                candidates: [marker, ...senderCandidates],
              });
              continue;
            }
            resolved ??= await resolvedMatches(userId);
            const evidence = findReceiptEvidence(resolved, next);
            if (evidence) {
              const waiting = forMovementPerson(candidates, match.personId)
                .filter(
                  (candidate) =>
                    candidate.kind === "income" &&
                    candidate.settledAmount == null &&
                    normalizeSearch(candidate.name) === normalizeSearch(evidence.title) &&
                    Math.abs(
                      Math.round(
                        (Date.parse(candidate.dueDate ?? candidate.purchaseDate) -
                          Date.parse(date)) /
                          86_400_000,
                      ),
                    ) <= 10,
                )
                .sort(
                  (a, b) =>
                    Math.abs(Date.parse(a.dueDate ?? a.purchaseDate) - Date.parse(date)) -
                    Math.abs(Date.parse(b.dueDate ?? b.purchaseDate) - Date.parse(date)),
                )[0];
              const target = waiting ?? evidenceCandidate(`named:${match.id}`, evidence, next);
              try {
                await settleCandidate(
                  userId,
                  target,
                  date,
                  amount,
                  cleanInstitutionName(match.sourceBank),
                );
              } catch {
                continue;
              }
              const marker = namedMarkerFor(target);
              updates.push({
                id: match.id,
                data: {
                  status: "auto",
                  matchedName: evidence.title,
                  candidates: [marker, ...senderCandidates],
                },
              });
              resolvedIds.add(match.id);
              resolvedRecent.push({
                ...match,
                status: "auto",
                matchedName: evidence.title,
                candidates: [marker, ...senderCandidates],
              });
              continue;
            }
            if (isPayrollCredit(match.description)) continue;
          }
          const learned = learnedRuleFor(
            loadedRules,
            match.description,
            match.direction,
            senderKey,
          );
          if (!learned || isThirteenthCredit(learned)) continue;
          const candidates = forMovementPerson(
            await candidatesForMonth(date.slice(0, 7)),
            match.personId,
          );
          const waiting = candidates.some(
            (candidate) =>
              candidate.settledAmount == null &&
              normalizeSearch(candidate.name) === normalizeSearch(learned) &&
              (match.direction === "credit"
                ? candidate.kind === "income"
                : candidate.kind !== "income"),
          );
          if (waiting) {
            const decision = decideBankSyncMatch(
              {
                amount,
                date,
                description: match.description,
                direction: match.direction === "credit" ? "credit" : "debit",
                sourceBank: cleanInstitutionName(match.sourceBank),
              },
              candidates,
              learned,
            );
            if (
              !decision.automatic ||
              !decision.suggested ||
              normalizeSearch(decision.suggested.name) !== normalizeSearch(learned)
            )
              continue;
            try {
              await settleCandidate(
                userId,
                decision.suggested,
                date,
                amount,
                cleanInstitutionName(match.sourceBank),
              );
            } catch {
              continue;
            }
            updates.push({
              id: match.id,
              data: {
                status: "auto",
                matchedName: matchedLabel(decision.suggested),
                candidates: senderCandidates,
              },
            });
            resolvedIds.add(match.id);
            resolvedRecent.push({
              ...match,
              status: "auto",
              matchedName: matchedLabel(decision.suggested),
              candidates: senderCandidates,
            });
            continue;
          }
          // No waiting lançamento: only a name the user registered
          // themselves auto-creates the next expense occurrence. Receipts
          // already went through sender/text evidence above, so a learned
          // link alone never invents a receipt with a different amount/date.
          if (match.direction === "credit") continue;
          namedKeys ??= await namedDescriptionKeys(userId);
          const key = bankSyncDescriptionKey(match.description);
          if (![...namedKeys].some((namedKey) => bankDescriptionKeysMatch(namedKey, key))) continue;
          try {
            await settleCandidate(
              userId,
              {
                id: `named:${match.id}`,
                name: learned,
                amount,
                dueDate: date,
                purchaseDate: date,
                kind: "expense",
                recordId: null,
                recurringRuleId: null,
                customName: true,
                statementDescription: match.description,
                ...categoryHintsForNamed(match.description, learned),
                personId: match.personId,
              },
              date,
              amount,
              cleanInstitutionName(match.sourceBank),
            );
          } catch {
            continue;
          }
          updates.push({
            id: match.id,
            data: { status: "auto", matchedName: learned, candidates: [namedNewMarker] },
          });
          resolvedIds.add(match.id);
          resolvedRecent.push({
            ...match,
            status: "auto",
            matchedName: learned,
            candidates: [namedNewMarker],
          });
        }
        await updateMatchesBatch(userId, updates);
        if (resolvedIds.size) allPending = allPending.filter((match) => !resolvedIds.has(match.id));
      } catch {
        // Re-deciding must never break the sync screen; the next statement
        // reading still resolves the named occurrence.
      }
    }
    if (resolvedRecent.length) {
      recent = [...resolvedRecent, ...recent]
        .sort((a, b) => b.date.getTime() - a.date.getTime())
        .slice(0, 10);
    }
    const pending = displayPending();
    // Existing category/subcategory names appearing in a description also
    // suggest themselves on the card; read once, only when a debit pending
    // could carry a suggestion, and never break the screen for it.
    const categoryNames = pending.some((match) => match.direction !== "credit")
      ? await (transactions.listCategoryNames?.(userId) ?? Promise.resolve([])).catch(() => [])
      : [];
    const presentedConnections = connections.map((entry) => presentConnection(entry, authUserId));
    return {
      connected: connections.length > 0,
      itemCount: connections.reduce((total, entry) => total + entry.itemIdsEncrypted.length, 0),
      lastSyncAt:
        connections
          .map((entry) => entry.lastSyncAt)
          .filter((date): date is Date => date !== null)
          .sort((a, b) => b.getTime() - a.getTime())[0]
          ?.toISOString() ?? null,
      lastError: connections.find((entry) => entry.lastError)?.lastError ?? null,
      connections: presentedConnections,
      myConnection: presentedConnections.find((entry) => entry.mine) ?? null,
      ownTransfersVisibility,
      ownTransfersPendingCount,
      // While the choice is open, own-account transfers stay out of the
      // confirmation list; the prompt count above is what surfaces them.
      pending: pending
        .filter((match) => ownTransfersVisibility !== null || !ownPendingIds.has(match.id))
        .map((match) => present(match, ownPendingIds, categoryNames)),
      recent: recent.map((match) => present(match)),
      oneOffGroups: await (transactions.listOneOffGroups?.(userId) ?? Promise.resolve([])).catch(
        () => [],
      ),
      incomeSchedules: schedules.map((schedule) => presentSchedule(schedule, toDateString(now()))),
    };
  }

  /**
   * The fatura behind one card lançamento: its purchases belong inside that
   * lançamento, not in Integrações. When two card entries share the month
   * (one per person), month alone never identifies a fatura: the bill must
   * prove it belongs to this entry by holder person, or by institution plus
   * a matching total. Otherwise the other person's purchases would show up
   * inside this lançamento just because only one card is connected.
   */
  async function cardBill(userId: string, query: BankCardBillQuery) {
    const isCardBill =
      normalizeSearch(query.name).includes("cartao") || Boolean(query.cardName?.trim());
    if (!isCardBill) return { bill: null };
    const bills = groupCardBills(await repository.listCardExpenses(userId, 600));
    const targetMonth = (query.dueDate ?? `${query.period}-01`).slice(0, 7);
    const currentMonth = toDateString(now()).slice(0, 7);
    let candidates = bills.filter(
      (bill) =>
        bill.dueDate?.slice(0, 7) === targetMonth ||
        // Open fatura without a due date belongs to the current cycle.
        (bill.dueDate === null && targetMonth >= currentMonth),
    );
    if (!candidates.length) {
      // The entry month and the bill due month can differ by one
      // (bill named by the purchase month, due at the start of the next):
      // fall back to the neighbouring months and let the score decide.
      candidates = bills.filter((bill) => {
        if (!bill.dueDate) return false;
        const month = bill.dueDate.slice(0, 7);
        return month === shiftMonth(targetMonth, -1) || month === shiftMonth(targetMonth, 1);
      });
    }
    if (!candidates.length) return { bill: null };
    // Distinct card entries in the same month make the match ambiguous by
    // construction; a single entry keeps the lenient month match.
    let ambiguousEntries = false;
    try {
      const entries = await transactions.listUnpaid(userId, targetMonth);
      const distinct = new Set(
        entries
          .filter(
            (entry) =>
              entry.kind === "invoice" &&
              (entry.dueDate ?? entry.purchaseDate).slice(0, 7) === targetMonth,
          )
          .map(
            (entry) =>
              `${normalizeSearch(entry.name)}|${entry.personId ?? normalizeSearch(entry.personName ?? "")}`,
          ),
      );
      ambiguousEntries = distinct.size > 1;
    } catch {
      // Without the entry list, fall back to requiring evidence whenever
      // the query itself names a person.
      ambiguousEntries = Boolean(query.personId || query.personName);
    }
    // Entries are often registered under the account admin while the name
    // carries the card owner ("Cartão <pessoa>"): that name is the person
    // identity for the fatura, ahead of the registered person.
    let effectiveQuery = query;
    try {
      const owners = (await transactions.listOwners?.(userId)) ?? [];
      for (const label of [query.name, query.cardName, query.accountName]) {
        if (!label) continue;
        const labelTokens = new Set(identityTokens(label));
        const named = owners.filter((owner) =>
          identityTokens(owner.name).some((token) => labelTokens.has(token)),
        );
        if (named.length === 1) {
          effectiveQuery = { ...query, personId: named[0].id, personName: named[0].name };
          break;
        }
        if (named.length > 1) break;
      }
    } catch {
      // Keep the query person when owners cannot be read.
    }
    const scored = candidates
      .map((bill) => ({ bill, ...cardBillEvidence(bill, effectiveQuery) }))
      .filter((entry) => !entry.conflict)
      .filter((entry) => !ambiguousEntries || entry.proven)
      .sort((a, b) => b.score - a.score);
    const [best, second] = scored;
    if (!best) return { bill: null };
    if (second && best.score <= second.score) return { bill: null };
    return { bill: best.bill };
  }

  /**
   * How this entry came in the bank statement, shown as an observation
   * in its detail so the user can see what
   * it was linked to. Identified by matched name + settlement date, with
   * the settled amount breaking ties (split credits keep the full amount).
   */
  async function statementEntry(userId: string, query: BankStatementEntryQuery) {
    const matches = await repository.listMatches(userId, ["auto", "confirmed"], 600);
    const name = normalizeSearch(query.name);
    const named = matches.filter((match) => {
      if (!match.matchedName || toDateString(match.date) !== query.date) return false;
      return match.matchedName
        .split(" + ")
        .some(
          (part) => normalizeSearch(part) === name || normalizeSearch(part).startsWith(`${name} `),
        );
    });
    const exact = named.filter(
      (match) => Math.abs(Math.abs(Number(match.amount)) - query.amount) < 0.005,
    );
    const found = exact[0] ?? (named.length === 1 ? named[0] : null);
    if (!found) return { entry: null };
    return {
      entry: {
        description: found.description,
        amount: Math.abs(Number(found.amount)),
        date: toDateString(found.date),
        status: found.status as "auto" | "confirmed",
      },
    };
  }

  /**
   * Connects (or updates) the authenticated login's own bank connection.
   * The other login's connection and credentials are never touched. The
   * first reading runs right away; if this login's credentials fail, that
   * error surfaces even when the other connection read fine, so a wrong
   * secret is not masked by the partner's working connection.
   */
  async function connect(input: ConnectBankSyncInput, userId: string, authUserId: string = userId) {
    await repository.upsertConnection({
      userId,
      authUserId,
      clientIdEncrypted: encrypt(input.clientId),
      clientSecretEncrypted: encrypt(input.clientSecret),
      itemIdsEncrypted: [...new Set(input.itemIds)].map((itemId) => encrypt(itemId)),
    });
    const { result, failures } = await syncConnections(userId);
    const ownFailure = failures.find((failure) => failure.authUserId === authUserId);
    if (ownFailure) throw ownFailure.error;
    return result;
  }

  async function sync(userId: string, month?: string, authUserId: string = userId) {
    const { result, failures, connectionCount } = await syncConnections(userId, month);
    // Every connection failing is a failed reading; one failing while the
    // other synced is reported in the result and in that connection's
    // status, without blocking the other login's movements.
    if (failures.length && failures.length >= connectionCount) {
      throw failures[0].error;
    }
    void authUserId;
    return result;
  }

  async function syncConnections(userId: string, month?: string) {
    const connections = await listConnections(userId);
    if (!connections.length) {
      throw notFound("Bank connection not found", "BANK_SYNC_NOT_CONNECTED");
    }
    const today = toDateString(now());
    if (month && month > today.slice(0, 7)) {
      throw badRequest("Escolha um mês até o mês atual.", "BANK_SYNC_INVALID_MONTH");
    }
    // Manual month: read that month's statement, reaching back the early
    // tolerance (bills paid weeks before the due date) and forward the normal tolerance for late payments,
    // and reprocess ignored/pending rows. Normal reading keeps the recent
    // lookback window.
    const dateFrom = month
      ? shiftDate(`${month}-01`, -bankSyncEarlyToleranceDays)
      : shiftDate(today, -bankSyncLookbackDays);
    const dateTo = month ? shiftDate(endOfMonth(month), bankSyncToleranceDays) : undefined;
    const owners = (await transactions.listOwners?.(userId)) ?? [];
    // Read every login connection of the shared account. Each movement is
    // tagged with the person of the login that read it; the same provider
    // movement seen through two connections (a shared/joint account, or a
    // transfer whose two legs live in different logins) enters once, while
    // both legs of a transfer between the two people are seen together so
    // the neutral own-transfer detection covers them.
    const failures: Array<{ authUserId: string; error: unknown }> = [];
    const readConnections: BankSyncConnectionRecord[] = [];
    const debitByExternalId = new Map<string, BankDebit>();
    const cardExpenseByExternalId = new Map<string, BankCardExpense>();
    for (const connection of connections) {
      try {
        const read = await gateway.listDebits({
          clientId: decrypt(connection.clientIdEncrypted),
          clientSecret: decrypt(connection.clientSecretEncrypted),
          itemIds: connection.itemIdsEncrypted.map((itemId) => decrypt(itemId)),
          dateFrom,
          dateTo,
        });
        readConnections.push(connection);
        const personId = connectionPersonId(connection, owners);
        for (const debit of read.debits) {
          if (debit.date < dateFrom || (dateTo && debit.date > dateTo)) continue;
          if (!debitByExternalId.has(debit.externalId)) {
            debitByExternalId.set(debit.externalId, { ...debit, personId });
          }
        }
        for (const expense of read.cardExpenses) {
          if (!cardExpenseByExternalId.has(expense.externalId)) {
            cardExpenseByExternalId.set(expense.externalId, { ...expense, personId });
          }
        }
      } catch (error) {
        failures.push({ authUserId: connection.authUserId, error });
        await repository.updateSyncState(userId, connection.authUserId, {
          lastError: error instanceof Error ? error.message.slice(0, 300) : "Erro na sincronização",
        });
      }
    }
    const debits = [...debitByExternalId.values()];
    const readCardExpenses = [...cardExpenseByExternalId.values()];
    try {
      // Movements already known (pending/auto) are skipped below, so stamp
      // their origin bank here; otherwise the pending list would keep
      // showing old rows without the bank until they are resolved.
      const movementPersonId = (debit: BankDebit) =>
        debit.personId ?? matchOwnerPersonId(debit.accountOwner, owners);
      await repository.updateMatchSources?.(
        userId,
        debits.flatMap((debit) => {
          const sourceBank = cleanInstitutionName(debit.sourceBank);
          const personId = movementPersonId(debit);
          return sourceBank || personId
            ? [{ externalId: debit.externalId, sourceBank, personId }]
            : [];
        }),
      );
      // Card purchases reach further back than the statement window (the
      // gateway already bounds them); only the manual month's end applies.
      const cardExpenses = readCardExpenses.filter((expense) => !dateTo || expense.date <= dateTo);
      if (cardExpenses.length) {
        await repository.upsertCardExpenses(
          userId,
          cardExpenses.map((expense) => ({
            externalId: expense.externalId,
            cardName: expense.cardName,
            sourceBank: cleanInstitutionName(expense.sourceBank),
            personId: expense.personId ?? matchOwnerPersonId(expense.ownerName, owners),
            description: expense.description,
            amount: expense.amount.toFixed(2),
            date: new Date(`${expense.date}T12:00:00.000Z`),
            status: expense.status,
            installmentNumber: expense.installmentNumber,
            totalInstallments: expense.totalInstallments,
            billKey: expense.billKey,
            billDueDate: expense.billDueDate
              ? new Date(`${expense.billDueDate}T12:00:00.000Z`)
              : null,
          })),
        );
      }
      const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
      const ownTransfersVisibility =
        connections.find((entry) => entry.ownTransfersVisibility)?.ownTransfersVisibility ?? null;
      // Own-account transfers only changed pockets: they never settle
      // expense/income by themselves and never teach a learned link; a
      // generic rule learned from one before is removed so it cannot
      // settle a later transfer. Whether they wait for confirmation is
      // the user's saved choice — with no choice yet they wait, and the
      // sync screen asks instead of hiding them silently.
      const neutralIds = neutralOwnTransferIds(debits, ownerNames);
      for (const debit of debits) {
        if (neutralIds.has(debit.externalId)) {
          await deleteLearnedRules(userId, debit.description);
        }
      }
      // Clear pending rows left from before these rules existed: own-account
      // transfers (only when the user chose to hide them) and the credit
      // leg of a card bill payment are neutral.
      const pendingBefore = await repository.listMatches(userId, ["pending"], 500);
      for (const pendingMatch of pendingBefore) {
        if (
          ownTransfersVisibility === "hide" &&
          (neutralIds.has(pendingMatch.externalId) ||
            isOwnTransferMatch(pendingMatch) ||
            isOwnBankTransfer(
              {
                description: pendingMatch.description,
                direction: pendingMatch.direction === "credit" ? "credit" : "debit",
              },
              ownerNames,
            ))
        ) {
          await repository.updateMatch(userId, pendingMatch.id, {
            status: "ignored",
            matchedName: ownTransferMatchedName,
            candidates: [],
          });
        } else if (
          pendingMatch.direction === "credit" &&
          isCardBillPayment(pendingMatch.description)
        ) {
          await repository.updateMatch(userId, pendingMatch.id, {
            status: "ignored",
            matchedName: "Pagamento de fatura do cartão",
          });
        }
      }
      const known = await repository.knownExternalIds(
        userId,
        debits.map((debit) => debit.externalId),
        month !== undefined,
      );
      // A pending card bill payment is re-decided on every reading: the card
      // entry may only now be identifiable (partial/advance toward the open
      // bill), and it must never sit waiting as a would-be new expense.
      const pendingBillPaymentIds = new Set(
        pendingBefore
          .filter((match) => match.direction !== "credit" && isCardBillPayment(match.description))
          .map((match) => match.externalId),
      );
      for (const externalId of pendingBillPaymentIds) known.delete(externalId);
      // A pending payroll credit in a 13º parcel month is likewise
      // re-decided on every reading, so it links by itself on the next
      // opening instead of waiting for a manual month re-read.
      for (const match of pendingBefore) {
        if (match.direction !== "credit") continue;
        // Payroll and named-receipt pendings are re-decided on every
        // reading too: the expected payday or the taught sender/text
        // evidence may only now identify them.
        if (
          isPayrollCredit(match.description) ||
          bankReceiptDescriptionKey(match.description) ||
          senderMarkerOf(match)
        )
          known.delete(match.externalId);
      }
      const fresh = debits.filter((debit) => !known.has(debit.externalId));
      const candidates = fresh.length ? await transactions.listUnpaid(userId, month) : [];
      const schedules = fresh.length ? await repository.listIncomeSchedules(userId) : [];
      const fulfilled = fresh.length ? await fulfilledSlotKeys(userId) : new Set<string>();
      const rules = new Map(
        (await repository.listRules(userId)).map((rule) => [rule.descriptionKey, rule.targetName]),
      );
      const namedKeys = fresh.length ? await namedDescriptionKeys(userId) : new Set<string>();
      const resolvedEvidence = fresh.some((debit) => debit.direction === "credit")
        ? await resolvedMatches(userId)
        : [];
      const reserved = new Set<string>();
      let settled = 0;
      let pending = 0;
      for (const debit of fresh.sort((a, b) => a.date.localeCompare(b.date))) {
        const personId = movementPersonId(debit);
        const senderKey = senderKeyForDebit(debit);
        if (neutralIds.has(debit.externalId)) {
          if (ownTransfersVisibility === "hide") {
            await repository.insertMatch(
              matchData(userId, debit, "ignored", [], ownTransferMatchedName, personId, senderKey),
            );
          } else {
            // No choice yet, or chosen "show": waits for the user like any
            // other movement, but never auto-settles (no learned link, no
            // payday slot) — suggestions only, marked as own-account.
            pending += 1;
            const suggestions = decideBankSyncMatch(
              debit,
              forMovementPerson(
                candidates.filter((candidate) => !reserved.has(candidate.id)),
                personId,
              ),
              null,
            )
              .candidates.slice(0, 5)
              .map(publicCandidate);
            await repository.insertMatch(
              matchData(
                userId,
                debit,
                "pending",
                [ownTransferMarker, ...suggestions],
                null,
                personId,
                senderKey,
              ),
            );
          }
          continue;
        }
        if (debit.direction === "credit" && isCardBillPayment(debit.description)) {
          await repository.insertMatch(
            matchData(
              userId,
              debit,
              "ignored",
              [],
              "Pagamento de fatura do cartão",
              personId,
              senderKey,
            ),
          );
          continue;
        }
        const slots =
          debit.direction === "credit"
            ? slotCandidates(
                schedules,
                debit.date,
                debit.description,
                debit.amount,
                candidates,
                fulfilled,
              )
            : [];
        const available = forMovementPerson(
          [...candidates, ...slots].filter((candidate) => !reserved.has(candidate.id)),
          personId,
        );
        // Vacation / bigger-than-usual credit: probably two paydays in one.
        // Never guess the split; offer the next slots to divide or pick one.
        const splitSlots = slots.filter((candidate) => {
          const expected = candidate.scheduleSlot?.expectedAmount;
          return (
            isVacationCredit(debit.description) ||
            (expected !== null &&
              expected !== undefined &&
              debit.amount > expected * incomeScheduleSplitRatio)
          );
        });
        const sameSchedule = splitSlots
          .filter(
            (candidate) =>
              candidate.scheduleSlot?.scheduleId === splitSlots[0]?.scheduleSlot?.scheduleId,
          )
          .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate))
          .slice(0, 2);
        if (debit.direction === "credit" && sameSchedule.length >= 2) {
          pending += 1;
          await repository.insertMatch(
            matchData(
              userId,
              debit,
              "pending",
              sameSchedule.slice(0, 4).map(publicCandidate),
              null,
              personId,
              senderKey,
            ),
          );
          continue;
        }
        // A learned link pointing at the 13º (or taught by a payroll
        // description, which salary and 13º share) must never decide the
        // next credit: the 13º is only itself, decided by its schedule and
        // date, without touching the salary payments around it. Such a
        // legacy rule is removed instead of applied.
        const rawLearned = learnedRuleFor(rules, debit.description, debit.direction, senderKey);
        const learned =
          rawLearned && canLearnBankDescription(debit.description, rawLearned) ? rawLearned : null;
        if (rawLearned && !learned) {
          await deleteLearnedRules(userId, debit.description, undefined, senderKey);
          rules.delete(bankSyncDescriptionKey(debit.description));
        }
        // Payroll first: description type + expected payday + discount-
        // tolerant amount identify salary vs advance. A clear target
        // settles even when generic amount matching would see two income
        // entries; an ambiguous one must not be guessed by that matching.
        const payroll =
          debit.direction === "credit"
            ? payrollTarget(
                schedules,
                debit.date,
                debit.description,
                debit.amount,
                candidates.filter((candidate) => !reserved.has(candidate.id)),
                fulfilled,
                personId,
              )
            : null;
        if (payroll?.candidate) {
          const matched = payroll.candidate;
          try {
            await settleCandidate(
              userId,
              matched,
              debit.date,
              debit.amount,
              cleanInstitutionName(debit.sourceBank),
            );
            reserved.add(matched.id);
            if (matched.scheduleSlot)
              fulfilled.add(`${matched.name}|${matched.scheduleSlot.expectedDate}`);
            settled += 1;
            await deleteLearnedRules(userId, debit.description, undefined, senderKey);
            await repository.insertMatch(
              matchData(
                userId,
                debit,
                "auto",
                [namedMarkerFor(matched)],
                matchedLabel(matched),
                personId,
                senderKey,
              ),
            );
            continue;
          } catch {
            pending += 1;
            await repository.insertMatch(
              matchData(
                userId,
                debit,
                "pending",
                payroll.options.map(publicCandidate),
                null,
                personId,
                senderKey,
              ),
            );
            continue;
          }
        }
        // Named receipt evidence: same sender + text without numbers, a
        // similar amount and a similar cycle date enter under the taught
        // title without confirmation, into a waiting same-named entry when
        // one exists or auto-created otherwise.
        if (debit.direction === "credit" && !isCardBillPayment(debit.description)) {
          const next: ReceiptMovement = {
            description: debit.description,
            amount: debit.amount,
            date: debit.date,
            personId,
            sourceBank: debit.sourceBank,
            senderKey,
          };
          const evidence = findReceiptEvidence(resolvedEvidence, next);
          if (evidence) {
            const waiting = available
              .filter(
                (candidate) =>
                  candidate.kind === "income" &&
                  candidate.settledAmount == null &&
                  normalizeSearch(candidate.name) === normalizeSearch(evidence.title) &&
                  Math.abs(
                    Math.round(
                      (Date.parse(candidate.dueDate ?? candidate.purchaseDate) -
                        Date.parse(debit.date)) /
                        86_400_000,
                    ),
                  ) <= 10,
              )
              .sort(
                (a, b) =>
                  Math.abs(Date.parse(a.dueDate ?? a.purchaseDate) - Date.parse(debit.date)) -
                  Math.abs(Date.parse(b.dueDate ?? b.purchaseDate) - Date.parse(debit.date)),
              )[0];
            const target =
              waiting ?? evidenceCandidate(`named:${debit.externalId}`, evidence, next);
            try {
              await settleCandidate(
                userId,
                target,
                debit.date,
                debit.amount,
                cleanInstitutionName(debit.sourceBank),
              );
              if (waiting) reserved.add(waiting.id);
              settled += 1;
              await repository.insertMatch(
                matchData(
                  userId,
                  debit,
                  "auto",
                  [namedMarkerFor(target)],
                  evidence.title,
                  personId,
                  senderKey,
                ),
              );
              continue;
            } catch {
              // Fall through to manual confirmation below.
            }
          }
        }
        let decision = decideBankSyncMatch(debit, available, learned);
        if (payroll && !payroll.candidate && decision.automatic) {
          decision = {
            ...decision,
            automatic: false,
            suggested: null,
            status: "multiple",
            candidates: payroll.options.length ? payroll.options : decision.candidates,
          };
        }
        // A random Pix recebido must not auto-settle an expected payday:
        // slot auto-settle needs a salary-like description or a learned link.
        if (
          decision.automatic &&
          decision.suggested?.scheduleSlot &&
          decision.reason !== "learned" &&
          !isPayrollCredit(debit.description) &&
          !/pagamento|adiantamento|ferias|13|decimo/.test(normalizeSearch(debit.description))
        ) {
          decision = { ...decision, automatic: false, suggested: null, status: "multiple" };
        }
        const descriptionKey = bankSyncDescriptionKey(debit.description);
        // Description the user named themselves: no lançamento waits
        // for it, so each new
        // occurrence creates its own já baixado with that name. Only when
        // nothing existing was suggested, so a real lançamento never loses.
        if (
          debit.direction !== "credit" &&
          !decision.automatic &&
          !isCardBillPayment(debit.description) &&
          learned &&
          [...namedKeys].some((namedKey) => bankDescriptionKeysMatch(namedKey, descriptionKey)) &&
          // Only a same-named lançamento still waiting (unpaid, or settled
          // without the real amount) blocks auto-creation. One already
          // baixado with its real amount is a previous occurrence — the
          // next market with the same registered name is a new entry.
          !available.some(
            (candidate) =>
              candidate.settledAmount == null &&
              normalizeSearch(candidate.name) === normalizeSearch(learned),
          )
        ) {
          const named: Candidate = {
            id: `named:${debit.externalId}`,
            name: learned,
            amount: debit.amount,
            dueDate: debit.date,
            purchaseDate: debit.date,
            kind: "expense",
            recordId: null,
            recurringRuleId: null,
            customName: true,
            statementDescription: debit.description,
            ...categoryHintsForNamed(debit.description, learned),
            personId,
          };
          try {
            await settleCandidate(
              userId,
              named,
              debit.date,
              debit.amount,
              cleanInstitutionName(debit.sourceBank),
            );
            settled += 1;
            await repository.insertMatch(
              matchData(userId, debit, "auto", [namedNewMarker], learned, personId, senderKey),
            );
            continue;
          } catch {
            // Creation refused: fall through to manual confirmation below.
          }
        }
        if (decision.automatic && decision.suggested) {
          const matched = decision.suggested;
          try {
            await settleCandidate(
              userId,
              matched,
              debit.date,
              debit.amount,
              cleanInstitutionName(debit.sourceBank),
            );
          } catch {
            // One entry refusing settlement must not abort the whole reading:
            // leave it for manual confirmation and keep processing the rest.
            pending += 1;
            await repository.insertMatch(
              matchData(
                userId,
                debit,
                "pending",
                [publicCandidate(matched)],
                null,
                personId,
                senderKey,
              ),
            );
            continue;
          }
          if (matched.kind === "invoice" && isCardBillPayment(debit.description)) {
            // Partial/advance payments toward the same bill accumulate; a
            // second payment in the same reading must still find the entry.
            matched.alreadySettled = true;
            matched.settledDate = debit.date;
            matched.settledAmount = (matched.settledAmount ?? 0) + debit.amount;
          } else {
            reserved.add(matched.id);
          }
          if (matched.scheduleSlot)
            fulfilled.add(`${matched.name}|${matched.scheduleSlot.expectedDate}`);
          settled += 1;
          if (canLearnBankDescription(debit.description, matched.name)) {
            await repository.upsertRule(
              userId,
              debit.direction === "credit"
                ? bankReceiptDescriptionKey(debit.description) ||
                    (senderKey ? `sender:${senderKey}` : bankSyncDescriptionKey(debit.description))
                : bankSyncDescriptionKey(debit.description),
              matched.name,
            );
          } else {
            await deleteLearnedRules(userId, debit.description, undefined, senderKey);
          }
          await repository.insertMatch(
            matchData(
              userId,
              debit,
              "auto",
              debit.direction === "credit" ? [namedMarkerFor(matched)] : [],
              matchedLabel(matched),
              personId,
              senderKey,
            ),
          );
        } else {
          // No clear lançamento: wait for the user to link an existing one,
          // register a new name for it, or ignore it. Ignoring silently
          // would hide real expenses.
          pending += 1;
          const optionsForUser = decision.candidates.slice(0, 5).map(publicCandidate);
          await repository.insertMatch(
            matchData(userId, debit, "pending", optionsForUser, null, personId, senderKey),
          );
        }
      }
      for (const connection of readConnections) {
        await repository.updateSyncState(userId, connection.authUserId, {
          lastSyncAt: now(),
          lastError: null,
        });
      }
      return {
        result: {
          read: debits.length,
          settled,
          pending,
          month: month ?? null,
          cardExpenses: cardExpenses.length,
          failedConnections: failures.length,
        },
        failures,
        connectionCount: connections.length,
      };
    } catch (error) {
      for (const connection of readConnections) {
        await repository.updateSyncState(userId, connection.authUserId, {
          lastError: error instanceof Error ? error.message.slice(0, 300) : "Erro na sincronização",
        });
      }
      throw error;
    }
  }

  /**
   * Every existing entry the user can pick for a pending payment, not only
   * the suggested ones. Same window as confirm (month of the payment and
   * neighbours) and same kind as the suggestions, so a debit never settles
   * an income entry. Optional name search for the mobile picker.
   */
  async function listOptions(matchId: string, userId: string, search?: string) {
    const match = await repository.findMatch(userId, matchId);
    if (!match || match.status !== "pending")
      throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    const existing = await cachedCandidates(userId, toDateString(match.date).slice(0, 7));
    const slots =
      match.direction === "credit"
        ? slotCandidates(
            await repository.listIncomeSchedules(userId),
            toDateString(match.date),
            match.description,
            Math.abs(Number(match.amount)),
            existing,
            await fulfilledSlotKeys(userId),
          )
        : [];
    const term = normalizeSearch(search ?? "");
    const options = [...existing, ...slots]
      .filter((candidate) =>
        match.direction === "credit" ? candidate.kind === "income" : candidate.kind !== "income",
      )
      .filter((candidate) => !term || normalizeSearch(candidate.name).includes(term))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .slice(0, 200)
      .map(publicCandidate);
    return { options };
  }

  /**
   * Resolving one pending movement also resolves every other pending
   * movement with the same bank description (document numbers stripped by
   * the description key) and direction: the user just taught what that
   * description is, so equal cases must not wait for another manual tap.
   * Existing-entry links pick the same-named lançamento of each movement's
   * own month; a registered new name creates one lançamento per movement.
   * A movement whose lançamento does not exist yet, or whose settlement is
   * refused, stays pending instead of failing the manual confirmation.
   */
  async function resolveEqualPending(
    source: BankSyncMatchRecord,
    targetName: string,
    mode: "existing" | "named" | "statement",
    userId: string,
    reservedIds: ReadonlySet<string> = new Set(),
    candidatesByMonth: Map<string, Candidate[]> = new Map(),
  ) {
    // 13º and vacation never propagate: confirming one resolves only that
    // movement. Salary and salary advance propagate only to the same type
    // (sender+text evidence below), never to each other.
    if (
      isThirteenthCredit(source.description) ||
      isThirteenthCredit(targetName) ||
      isVacationCredit(source.description)
    )
      return;
    const sourceEvidence: BankSyncMatchRecord = {
      ...source,
      status: "confirmed",
      matchedName: targetName,
    };
    const equal = (await repository.listMatches(userId, ["pending"], 500))
      .filter(
        (match) =>
          match.id !== source.id &&
          match.direction === source.direction &&
          // Equal wording from the other person's account is a different
          // case: propagation never crosses from one person to another.
          (!source.personId || !match.personId || match.personId === source.personId) &&
          (source.direction === "credit" && mode !== "statement"
            ? receiptEvidenceMatches(sourceEvidence, {
                description: match.description,
                amount: Math.abs(Number(match.amount)),
                date: toDateString(match.date),
                personId: match.personId,
                sourceBank: match.sourceBank,
                senderKey: senderMarkerOf(match),
              })
            : sameBankDescription(match.description, source.description)),
      )
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    const reserved = new Set(reservedIds);
    // Month candidates, schedules and fulfilled slots are read once for the
    // whole propagation: re-listing them per equal movement multiplied the
    // confirmation latency by the number of equal pendings.
    let schedules: IncomeScheduleRecord[] | null = null;
    let fulfilled: Set<string> | null = null;
    let owners: Array<{ id: string; name: string }> | null = null;
    const updates: Array<{
      id: string;
      data: { status: string; matchedName: string | null; candidates: unknown[] };
    }> = [];
    for (const match of equal) {
      const date = toDateString(match.date);
      const amount = Math.abs(Number(match.amount));
      try {
        if (mode === "statement") {
          // "Nenhum desses" on one movement also launches every equal
          // pending movement, each under its own statement description.
          const name = statementEntryName(match.description);
          const originalCandidates = match.candidates;
          const originalMatchedName = match.matchedName;
          const claimed = await claimMatch(userId, match, "pending", {
            status: "confirmed",
            matchedName: name,
            candidates: [statementEntryMarker],
          });
          if (!claimed) continue;
          try {
            owners ??= (await transactions.listOwners?.(userId)) ?? [];
            await settleStatementEntry(userId, match, owners);
          } catch (error) {
            await repository.updateMatch(userId, match.id, {
              status: "pending",
              matchedName: originalMatchedName,
              candidates: originalCandidates,
            });
            throw error;
          }
          continue;
        }
        if (mode === "named") {
          const namedCandidate: Candidate = {
            id: `named:${match.id}`,
            name: targetName,
            amount,
            dueDate: date,
            purchaseDate: date,
            kind: match.direction === "credit" ? "income" : "expense",
            recordId: null,
            recurringRuleId: null,
            customName: true,
            statementDescription: match.description,
            ...categoryHintsForNamed(match.description, targetName),
            personId: match.personId,
          };
          await settleCandidate(
            userId,
            namedCandidate,
            date,
            amount,
            cleanInstitutionName(match.sourceBank),
          );
          const senderKey = senderMarkerOf(match);
          updates.push({
            id: match.id,
            data: {
              status: "confirmed",
              matchedName: targetName,
              candidates: [namedMarkerFor(namedCandidate), ...(senderKey ? [{ senderKey }] : [])],
            },
          });
          continue;
        }
        const existing = await cachedCandidates(userId, date.slice(0, 7), candidatesByMonth);
        if (match.direction === "credit") {
          schedules ??= await repository.listIncomeSchedules(userId);
          fulfilled ??= await fulfilledSlotKeys(userId);
        }
        const slots =
          match.direction === "credit"
            ? slotCandidates(
                schedules ?? [],
                date,
                match.description,
                Math.abs(Number(match.amount)),
                existing,
                fulfilled ?? new Set(),
              )
            : [];
        const sameName = forMovementPerson([...existing, ...slots], match.personId).filter(
          (entry) =>
            !reserved.has(entry.id) &&
            normalizeSearch(entry.name) === normalizeSearch(targetName) &&
            (match.direction === "credit" ? entry.kind === "income" : entry.kind !== "income") &&
            (!entry.alreadySettled ||
              entry.settledDate === date ||
              (entry.kind === "invoice" && isCardBillPayment(match.description))),
        );
        const candidate = isCardBillPayment(match.description)
          ? (decideBankSyncMatch(
              {
                amount,
                date,
                description: match.description,
                direction: match.direction === "credit" ? "credit" : "debit",
                sourceBank: cleanInstitutionName(match.sourceBank),
              },
              sameName,
              targetName,
            ).suggested ?? undefined)
          : sameName.sort(
              (a, b) =>
                Math.abs(Date.parse(a.dueDate ?? a.purchaseDate) - Date.parse(date)) -
                  Math.abs(Date.parse(b.dueDate ?? b.purchaseDate) - Date.parse(date)) ||
                Math.abs(a.amount - amount) - Math.abs(b.amount - amount),
            )[0];
        // A taught receipt with no waiting same-named entry auto-creates
        // under the taught title instead of staying pending.
        const target =
          candidate ??
          (match.direction === "credit"
            ? evidenceCandidate(
                `named:${match.id}`,
                { title: targetName, prior: sourceEvidence },
                {
                  description: match.description,
                  amount,
                  date,
                  personId: match.personId,
                  sourceBank: match.sourceBank,
                  senderKey: senderMarkerOf(match),
                },
              )
            : null);
        if (!target) continue;
        await settleCandidate(userId, target, date, amount, cleanInstitutionName(match.sourceBank));
        reserved.add(target.id);
        const senderKey = senderMarkerOf(match);
        updates.push({
          id: match.id,
          data: {
            status: "confirmed",
            matchedName: matchedLabel(target),
            candidates: [
              ...(match.direction === "credit" ? [namedMarkerFor(target)] : []),
              ...(senderKey ? [{ senderKey }] : []),
            ],
          },
        });
      } catch {
        // Leave this equal case pending; the manual confirmation stands.
      }
    }
    await updateMatchesBatch(userId, updates);
  }

  async function confirm(
    matchId: string,
    candidateIds: string[],
    userId: string,
    splitAmounts?: number[],
    authUserId: string = userId,
  ) {
    const match = await repository.findMatch(userId, matchId);
    if (!match) throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    // Double tap / retry after success: already resolved is success, not error.
    if (match.status !== "pending") return status(userId, authUserId);
    const existing = await transactions.listUnpaid(userId, toDateString(match.date).slice(0, 7));
    const slots =
      match.direction === "credit"
        ? slotCandidates(
            await repository.listIncomeSchedules(userId),
            toDateString(match.date),
            match.description,
            Math.abs(Number(match.amount)),
            existing,
            await fulfilledSlotKeys(userId),
          )
        : [];
    const pool = [...existing, ...slots];
    const chosen = candidateIds.map((candidateId) => {
      const candidate = pool.find((entry) => entry.id === candidateId);
      if (!candidate)
        throw badRequest(
          "Esse lançamento já foi baixado por outra movimentação. Escolha outro lançamento ou nenhum desses.",
          "BANK_SYNC_CANDIDATE_SETTLED",
        );
      return candidate;
    });
    const total = Math.abs(Number(match.amount));
    const amounts = splitAmounts?.length
      ? splitAmounts
      : chosen.length === 1
        ? [total]
        : defaultSplitAmounts(chosen, total);
    if (
      amounts.length !== chosen.length ||
      Math.abs(amounts.reduce((sum, value) => sum + value, 0) - total) > 0.01
    ) {
      throw badRequest(
        "A divisão precisa somar o valor que entrou no banco.",
        "BANK_SYNC_INVALID_SPLIT",
      );
    }
    for (const [index, candidate] of chosen.entries()) {
      await settleCandidate(
        userId,
        candidate,
        toDateString(match.date),
        amounts[index],
        cleanInstitutionName(match.sourceBank),
      );
    }
    // A manually confirmed own-account transfer (legacy pending) settles the
    // chosen lançamento, but its generic description must not be learned:
    // the next such transfer may serve a completely different purpose.
    const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
    const ownTransfer =
      isOwnTransferMatch(match) ||
      isOwnBankTransfer(
        {
          description: match.description,
          direction: match.direction === "credit" ? "credit" : "debit",
        },
        ownerNames,
      );
    const senderKey = senderMarkerOf(match);
    const isolated =
      isThirteenthCredit(match.description) ||
      isThirteenthCredit(chosen[0].name) ||
      isVacationCredit(match.description);
    const payroll = isPayrollCredit(match.description);
    if (ownTransfer || isolated || payroll) {
      // Salary/advance teach through the evidence marker below, never a
      // generic description rule both payments could share. 13º/vacation
      // teach nothing at all.
      await deleteLearnedRules(userId, match.description, undefined, senderKey);
    } else {
      await repository.upsertRule(userId, learnedRuleKeyFor(match), chosen[0].name);
    }
    await repository.updateMatch(userId, matchId, {
      status: "confirmed",
      matchedName: chosen.map(matchedLabel).join(" + ").slice(0, 160),
      candidates: [
        ...(chosen.length === 1 && !ownTransfer && !isolated ? [namedMarkerFor(chosen[0])] : []),
        ...(senderKey ? [{ senderKey }] : []),
      ],
    });
    // A split across paydays is specific to this credit; a single link
    // teaches sender+text, so equal pending cases resolve with it.
    if (!ownTransfer && !isolated && chosen.length === 1) {
      await resolveEqualPending(
        match,
        chosen[0].name,
        "existing",
        userId,
        new Set(chosen.map((candidate) => candidate.id)),
        new Map([[toDateString(match.date).slice(0, 7), existing]]),
      );
    }
    return status(userId, authUserId);
  }

  async function saveIncomeSchedule(
    input: SaveIncomeScheduleInput,
    userId: string,
    id?: string,
    authUserId: string = userId,
  ) {
    const data = {
      name: input.name,
      kind: input.kind,
      ruleType: input.ruleType,
      days: [...new Set(input.days)].sort((a, b) => a - b),
      months: [...new Set(input.months)].sort((a, b) => a - b),
      expectedAmount:
        input.expectedAmount === null || input.expectedAmount === undefined
          ? null
          : input.expectedAmount.toFixed(2),
      personId: input.personId ?? null,
    };
    if (id) {
      const updated = await repository.updateIncomeSchedule(userId, id, data);
      if (!updated) throw notFound("Income schedule not found", "INCOME_SCHEDULE_NOT_FOUND");
    } else {
      await repository.insertIncomeSchedule({ userId, ...data });
    }
    return status(userId, authUserId);
  }

  async function deleteIncomeSchedule(id: string, userId: string, authUserId: string = userId) {
    const removed = await repository.deleteIncomeSchedule(userId, id);
    if (!removed) throw notFound("Income schedule not found", "INCOME_SCHEDULE_NOT_FOUND");
    return status(userId, authUserId);
  }

  /**
   * Register a new own name for a pending movement: creates the
   * lançamento já baixado with the real amount/date and learns the bank
   * description, so the next occurrences enter alone with that name even
   * without fixed dates.
   */
  async function confirmNamed(
    matchId: string,
    rawName: string,
    userId: string,
    authUserId: string = userId,
  ) {
    const name = rawName.trim().slice(0, 120);
    if (!name) throw badRequest("Informe um nome para esse lançamento.", "BANK_SYNC_INVALID_NAME");
    const match = await repository.findMatch(userId, matchId);
    if (!match) throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    if (match.status !== "pending") return status(userId, authUserId);
    if (isCardBillPayment(match.description)) {
      throw badRequest(
        "Pagamento de fatura não vira despesa nova: vincule ao lançamento do cartão ou ignore.",
        "BANK_SYNC_CARD_BILL_PAYMENT",
      );
    }
    const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
    if (
      isOwnTransferMatch(match) ||
      isOwnBankTransfer(
        {
          description: match.description,
          direction: match.direction === "credit" ? "credit" : "debit",
        },
        ownerNames,
      )
    ) {
      throw badRequest(
        "Transferência entre contas próprias não vira lançamento.",
        "BANK_SYNC_OWN_TRANSFER",
      );
    }
    const date = toDateString(match.date);
    const amount = Math.abs(Number(match.amount));
    const namedCandidate: Candidate = {
      id: `named:${match.id}`,
      name,
      amount,
      dueDate: date,
      purchaseDate: date,
      kind: match.direction === "credit" ? "income" : "expense",
      recordId: null,
      recurringRuleId: null,
      customName: true,
      statementDescription: match.description,
      ...categoryHintsForNamed(match.description, name),
      personId: match.personId,
    };
    await settleCandidate(
      userId,
      namedCandidate,
      date,
      amount,
      cleanInstitutionName(match.sourceBank),
    );
    // Naming a 13º/vacation credit resolves only this movement: no learned
    // rule, no evidence marker and no propagation. Salary and salary
    // advance teach only their own type through the evidence marker; a
    // common receipt learns sender+text without numbers.
    const senderKey = senderMarkerOf(match);
    const isolated =
      isThirteenthCredit(match.description) ||
      isThirteenthCredit(name) ||
      isVacationCredit(match.description);
    if (isolated || isPayrollCredit(match.description)) {
      await deleteLearnedRules(userId, match.description, undefined, senderKey);
    } else {
      await repository.upsertRule(userId, learnedRuleKeyFor(match), name);
    }
    await repository.updateMatch(userId, matchId, {
      status: "confirmed",
      matchedName: name,
      candidates: isolated
        ? senderKey
          ? [{ senderKey }]
          : []
        : [namedMarkerFor(namedCandidate), ...(senderKey ? [{ senderKey }] : [])],
    });
    if (!isolated) await resolveEqualPending(match, name, "named", userId);
    return status(userId, authUserId);
  }

  /**
   * "Nenhum desses": the movement is not any suggested lançamento, but it
   * must not disappear either — it becomes its own já baixado/recebido
   * lançamento named after the statement description, with the real
   * amount/date, origin account/person and the default category. Equal
   * pendings launch the same way, each under its own description, without
   * crossing person. Nothing is learned: the next occurrence waits for
   * confirmation again, and a learned link to a rejected suggestion is
   * removed. Neutral exceptions stay neutral: an own-account transfer and
   * a card bill payment never become entries (that would double-count),
   * and a payroll credit launches isolated, without propagation, so the
   * salary/13º around it are never hijacked.
   */
  async function ignore(matchId: string, userId: string, authUserId: string = userId) {
    const match = await repository.findMatch(userId, matchId);
    if (!match) throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    // Double tap / retry after success: already resolved is success, and
    // the atomic claim below keeps a concurrent tap from creating twice.
    if (match.status !== "pending") return status(userId, authUserId);
    const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
    const neutral = neutralStatementException(match, ownerNames);
    if (neutral) {
      await repository.updateMatch(userId, matchId, {
        status: "ignored",
        matchedName: neutral,
        candidates: [],
      });
      await deleteLearnedRules(userId, match.description, undefined, senderMarkerOf(match));
      return status(userId, authUserId);
    }
    const name = statementEntryName(match.description);
    const originalCandidates = match.candidates;
    const originalMatchedName = match.matchedName;
    const claimed = await claimMatch(userId, match, "pending", {
      status: "confirmed",
      matchedName: name,
      candidates: [statementEntryMarker],
    });
    if (!claimed) return status(userId, authUserId);
    try {
      await settleStatementEntry(userId, match);
    } catch (error) {
      await repository.updateMatch(userId, matchId, {
        status: "pending",
        matchedName: originalMatchedName,
        candidates: originalCandidates,
      });
      throw error;
    }
    await deleteLearnedRules(userId, match.description, undefined, senderMarkerOf(match));
    if (!isPayrollCredit(match.description)) {
      await resolveEqualPending(match, name, "statement", userId);
    }
    return status(userId, authUserId);
  }

  /**
   * "Avulso": the movement becomes its own já baixado/recebido lançamento
   * named after the statement description, optionally inside a named
   * group (tag) so several one-off entries sum together — travel
   * expenses under one name, for example. Unlike a registered name it
   * teaches nothing: no learned rule, no propagation to equal pendings
   * or future readings, and no recurrence is created. Neutral
   * exceptions (own-account transfer, card bill payment) stay neutral.
   */
  async function confirmOneOff(
    matchId: string,
    rawGroupName: string | null | undefined,
    userId: string,
    authUserId: string = userId,
  ) {
    const groupName = rawGroupName?.trim().slice(0, 80) || null;
    const match = await repository.findMatch(userId, matchId);
    if (!match) throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    if (match.status !== "pending") return status(userId, authUserId);
    const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
    const neutral = neutralStatementException(match, ownerNames);
    if (neutral) {
      await repository.updateMatch(userId, matchId, {
        status: "ignored",
        matchedName: neutral,
        candidates: [],
      });
      await deleteLearnedRules(userId, match.description, undefined, senderMarkerOf(match));
      return status(userId, authUserId);
    }
    const name = statementEntryName(match.description);
    const originalCandidates = match.candidates;
    const originalMatchedName = match.matchedName;
    const claimed = await claimMatch(userId, match, "pending", {
      status: "confirmed",
      matchedName: name,
      candidates: [oneOffMarker],
    });
    if (!claimed) return status(userId, authUserId);
    try {
      await settleStatementEntry(userId, match, undefined, groupName);
    } catch (error) {
      await repository.updateMatch(userId, matchId, {
        status: "pending",
        matchedName: originalMatchedName,
        candidates: originalCandidates,
      });
      throw error;
    }
    await deleteLearnedRules(userId, match.description, undefined, senderMarkerOf(match));
    return status(userId, authUserId);
  }

  /**
   * Save the show/hide choice for own-account transfers and apply it at
   * once: "hide" clears the ones waiting for confirmation; "show" brings
   * back the recently neutralized ones (inside the reading window) as
   * normal pendings. A movement the user explicitly ignored never returns.
   */
  async function setOwnTransfersVisibility(
    visibility: OwnTransfersVisibility,
    userId: string,
    authUserId: string = userId,
  ) {
    const connections = await repository.listConnections(userId);
    if (!connections.length) {
      throw notFound("Bank connection not found", "BANK_SYNC_NOT_CONNECTED");
    }
    await repository.updateOwnTransfersVisibility(userId, visibility);
    if (visibility === "hide") {
      const ownerNames = (await transactions.listOwnerNames?.(userId)) ?? [];
      const pendingMatches = await repository.listMatches(userId, ["pending"], 500);
      const ownIds = detectOwnPendingIds(pendingMatches, ownerNames);
      for (const match of pendingMatches) {
        if (!ownIds.has(match.id)) continue;
        await repository.updateMatch(userId, match.id, {
          status: "ignored",
          matchedName: ownTransferMatchedName,
          candidates: [],
        });
        await deleteLearnedRules(userId, match.description, undefined, senderMarkerOf(match));
      }
    } else {
      const since = shiftDate(toDateString(now()), -bankSyncLookbackDays);
      const neutralized = (await repository.listMatches(userId, ["ignored"], 500)).filter(
        (match) =>
          match.matchedName === ownTransferMatchedName && toDateString(match.date) >= since,
      );
      for (const match of neutralized) {
        await repository.updateMatch(userId, match.id, {
          status: "pending",
          matchedName: null,
          candidates: [ownTransferMarker],
        });
      }
    }
    return status(userId, authUserId);
  }

  /** Disconnects only the authenticated login's own connection. */
  async function disconnect(userId: string, authUserId: string = userId) {
    await repository.deleteConnection(userId, authUserId);
    return status(userId, authUserId);
  }

  return {
    status,
    cardBill,
    statementEntry,
    connect,
    sync,
    options: listOptions,
    confirm,
    confirmNamed,
    confirmOneOff,
    ignore,
    disconnect,
    saveIncomeSchedule,
    deleteIncomeSchedule,
    setOwnTransfersVisibility,
  };
}

/** Group card purchases by bill, newest bill first, capped for the mobile list. */
function groupCardBills(records: BankCardExpenseRecord[]): BankCardBill[] {
  const prepared = records.map((record) => {
    // Rows stored before the cycle inference all sit in one ":aberta" group
    // stamped with the next due date; re-bucket them by purchase date so the
    // closed fatura shows up without waiting for a re-read.
    const storedDueDate = record.billDueDate ? toDateString(record.billDueDate) : null;
    const dueDate = record.billKey.endsWith(":aberta")
      ? inferBillDueDate(toDateString(record.date), storedDueDate)
      : storedDueDate;
    // The provider account behind the bill key separates two cards that
    // share a generic name, institution and due date (one per person);
    // merging them would mix both faturas into one wrong total. Legacy
    // rows without holder/institution merge into the compatible bill.
    const accountKey = record.billKey.includes(":")
      ? record.billKey.slice(0, record.billKey.indexOf(":"))
      : record.billKey;
    return { record, dueDate, accountKey };
  });
  // Subscription badge from the stored card history already loaded here:
  // same establishment and exact amount in another bill cycle, never an
  // installment purchase.
  const subscriptionIds = recurringCardSubscriptionIds(
    prepared.map(({ record, dueDate, accountKey }) => ({
      id: record.id,
      accountKey,
      description: record.description,
      amount: Number(record.amount),
      cycleMonth: (dueDate ?? toDateString(record.date)).slice(0, 7),
      installmentNumber: record.installmentNumber,
      totalInstallments: record.totalInstallments,
    })),
  );
  const grouped: Array<{ accountKey: string; bill: BankCardBill }> = [];
  for (const { record, dueDate, accountKey } of prepared) {
    const billKey = dueDate ? `ciclo-${dueDate}` : record.billKey;
    let bill = grouped.find(
      ({ accountKey: groupedAccountKey, bill: entry }) =>
        groupedAccountKey === accountKey &&
        entry.dueDate === dueDate &&
        compatibleIdentity(entry.cardName, record.cardName) &&
        compatibleIdentity(entry.sourceBank, record.sourceBank ?? null) &&
        compatibleIdentity(entry.personId, record.personId ?? null),
    )?.bill;
    if (!bill) {
      bill = {
        cardName: record.cardName,
        sourceBank: record.sourceBank ?? null,
        personId: record.personId ?? null,
        billKey,
        dueDate,
        total: 0,
        expenses: [],
      };
      grouped.push({ accountKey, bill });
    }
    bill.sourceBank ??= record.sourceBank ?? null;
    bill.personId ??= record.personId ?? null;
    const amount = Number(record.amount);
    bill.total = Math.round((bill.total + amount) * 100) / 100;
    bill.expenses.push({
      id: record.id,
      description: record.description,
      amount,
      date: toDateString(record.date),
      status: record.status === "pending" ? "pending" : "posted",
      installmentNumber: record.installmentNumber,
      totalInstallments: record.totalInstallments,
      recurringSubscription: subscriptionIds.has(record.id),
    });
  }
  return grouped
    .map(({ bill }) => ({
      ...bill,
      expenses: bill.expenses.sort((a, b) => b.date.localeCompare(a.date)),
    }))
    .sort((a, b) => (b.dueDate ?? "").localeCompare(a.dueDate ?? ""));
}

function compatibleIdentity<T>(left: T | null, right: T | null) {
  return left === null || right === null || left === right;
}

const genericIdentityTokens = new Set([
  "cartao",
  "credito",
  "debito",
  "fatura",
  "banco",
  "conta",
  "corrente",
  "poupanca",
  "pagamentos",
  "pagamento",
  "mastercard",
  "visa",
  "elo",
  "amex",
  "hipercard",
  "gold",
  "platinum",
  "black",
  "infinite",
  "signature",
  "standard",
  "classic",
  "meupluggy",
  "pluggy",
]);

/** Meaningful identity tokens, with institution aliases folded together. */
function identityTokens(value: string | null | undefined): string[] {
  return normalizeSearch(value ?? "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !genericIdentityTokens.has(token))
    .map((token) => (token === "nuconta" || token === "nu" ? "nubank" : token));
}

/**
 * Descriptions that must never be learned, because the same wording serves
 * different lançamentos:
 * - a generic bill-payment description ("Pagamento de fatura") identifies
 *   no card: learning it would settle every later bill payment, including
 *   the other person's card at the same institution, into the same
 *   lançamento. Only a description naming the institution/person may be
 *   learned.
 * - a payroll description carries the salary, the 13º parcels and vacation
 *   pay alike, and a target naming the 13º is a once-a-year parcel: learning
 *   either would make the 13º rule settle the salary payments before and
 *   after it. The 13º is only itself — decided by schedule and date,
 *   never by a learned description, and it teaches nothing to the next
 *   credits.
 */
/**
 * Category hints when the registered name is the self-explanatory
 * suggestion for this description ("Padaria" for a panificadora): the
 * created lançamento lands in the compatible category the account already
 * has instead of Outros. A different hand-typed name keeps Outros.
 */
function categoryHintsForNamed(description: string, name: string) {
  const suggestion = suggestBankEntryName(description);
  if (!suggestion || normalizeSearch(suggestion.name) !== normalizeSearch(name)) {
    // A name that is itself an existing category/subcategory ("Almoço")
    // lands there; selectBankEntryCategory falls back to Outros when no
    // such category exists, so this never invents one.
    return { categoryNames: [name] };
  }
  return {
    categoryNames: suggestion.categoryNames,
    parentCategoryNames: suggestion.parentCategoryNames,
  };
}

function canLearnBankDescription(description: string, targetName?: string | null) {
  if (isPayrollCredit(description)) return false;
  if (targetName && isThirteenthCredit(targetName)) return false;
  if (!isCardBillPayment(description)) return true;
  return identityTokens(description).some(
    (token) => !["pagamento", "pagto", "pago", "adiantamento", "antecipacao", "de"].includes(token),
  );
}

/**
 * Evidence that a fatura belongs to the opened lançamento. Holder person
 * proves it alone; institution only proves it together with a matching
 * total, because two people can hold cards at the same institution with
 * different totals. A different holder, or a known different institution,
 * is a conflict and never shows.
 */
function cardBillEvidence(bill: BankCardBill, query: BankCardBillQuery) {
  const personMatch = Boolean(bill.personId && query.personId && bill.personId === query.personId);
  const personConflict = Boolean(
    bill.personId && query.personId && bill.personId !== query.personId,
  );
  const billTokens = new Set([
    ...identityTokens(bill.cardName),
    ...identityTokens(bill.sourceBank),
  ]);
  const personTokens = new Set(identityTokens(query.personName));
  const entryTokens = new Set(
    [
      ...identityTokens(query.accountName),
      ...identityTokens(query.cardName),
      ...identityTokens(query.name),
    ].filter((token) => !personTokens.has(token)),
  );
  const institutionMatch = [...entryTokens].some((token) => billTokens.has(token));
  const institutionConflict = entryTokens.size > 0 && billTokens.size > 0 && !institutionMatch;
  const amount = query.amount ?? 0;
  const difference = Math.abs(bill.total - amount);
  const amountExact = amount > 1.01 && difference <= 0.01;
  const amountClose = amount > 1.01 && difference <= Math.max(1, amount * 0.02);
  const dueExact = Boolean(query.dueDate && bill.dueDate === query.dueDate);
  let score = 0;
  if (personMatch) score += 10;
  if (institutionMatch) score += 5;
  if (amountExact) score += 4;
  else if (amountClose) score += 3;
  if (dueExact) score += 2;
  return {
    score,
    conflict: personConflict || (institutionConflict && !personMatch),
    proven: personMatch || (institutionMatch && amountClose) || (amountExact && dueExact),
  };
}

/** Holder name from the provider matched to a registered person, if unique. */
function matchOwnerPersonId(
  ownerName: string | null | undefined,
  owners: ReadonlyArray<{ id: string; name: string }>,
): string | null {
  const ownerTokens = identityTokens(ownerName);
  if (!ownerTokens.length) return null;
  const matches = owners.filter((owner) => {
    const tokens = identityTokens(owner.name);
    return (
      tokens.length > 0 &&
      (tokens.every((token) => ownerTokens.includes(token)) ||
        ownerTokens.every((token) => tokens.includes(token)))
    );
  });
  return matches.length === 1 ? matches[0].id : null;
}

function publicCandidate(candidate: Candidate): BankSyncCandidate {
  return {
    id: candidate.id,
    name: candidate.name,
    amount: candidate.amount,
    dueDate: candidate.dueDate,
    purchaseDate: candidate.purchaseDate,
    kind: candidate.kind,
    settledAmount: candidate.settledAmount ?? null,
    personId: candidate.personId ?? null,
    personName: candidate.personName ?? null,
  };
}

/**
 * Suggestions/automatic links only offer lançamentos of the person whose
 * account the movement came from. Unknown on either side never hides an
 * entry: guessing wrong would strand the movement with no suggestion.
 */
function forMovementPerson<T extends { personId?: string | null }>(
  candidates: T[],
  personId: string | null | undefined,
): T[] {
  if (!personId) return candidates;
  return candidates.filter((candidate) => !candidate.personId || candidate.personId === personId);
}

/** Slot matches keep the expected date so the slot is never paid twice. */
function matchedLabel(candidate: Candidate) {
  return candidate.scheduleSlot
    ? `${candidate.name} · ${candidate.scheduleSlot.expectedDate}`
    : candidate.name;
}

/** Split default: expected amount per payday, remainder on the last one. */
function defaultSplitAmounts(chosen: Candidate[], total: number) {
  const expected = chosen.map((candidate) => candidate.scheduleSlot?.expectedAmount ?? null);
  if (expected.every((value) => value !== null)) {
    const amounts = expected as number[];
    const rest = Math.round((total - amounts.reduce((sum, value) => sum + value, 0)) * 100) / 100;
    amounts[amounts.length - 1] = Math.round((amounts[amounts.length - 1] + rest) * 100) / 100;
    if (amounts.every((value) => value > 0)) return amounts;
  }
  const each = Math.floor((total / chosen.length) * 100) / 100;
  return chosen.map((_, index) =>
    index === chosen.length - 1
      ? Math.round((total - each * (chosen.length - 1)) * 100) / 100
      : each,
  );
}

function matchData(
  userId: string,
  debit: BankDebit,
  status: string,
  candidates: unknown[],
  matchedName: string | null,
  personId: string | null = null,
  senderKey: string | null = null,
) {
  return {
    userId,
    externalId: debit.externalId,
    description: debit.description,
    amount: debit.amount.toFixed(2),
    date: new Date(`${debit.date}T12:00:00.000Z`),
    status,
    direction: debit.direction ?? "debit",
    sourceBank: cleanInstitutionName(debit.sourceBank),
    personId,
    // Sender identity for receipts is only the HMAC marker; the sender
    // document and raw name are never stored.
    candidates: senderKey ? [...candidates, { senderKey }] : candidates,
    matchedName,
  };
}

function present(
  record: BankSyncMatchRecord,
  ownPendingIds?: ReadonlySet<string>,
  categoryNames: readonly string[] = [],
): BankSyncMatch {
  return {
    id: record.id,
    description: record.description,
    amount: Math.abs(Number(record.amount)),
    date: toDateString(record.date),
    status: record.status as BankSyncMatch["status"],
    direction: record.direction === "credit" ? "credit" : "debit",
    sourceBank: cleanInstitutionName(record.sourceBank),
    ownTransfer: isOwnTransferMatch(record) || (ownPendingIds?.has(record.id) ?? false),
    cardBillPayment: isCardBillPayment(record.description),
    // Self-explanatory establishment type ("Padaria" for a panificadora),
    // offered as a one-tap name on the pending card. Never for the neutral
    // exceptions or payroll, and only on money out.
    suggestedName:
      record.status === "pending" &&
      record.direction !== "credit" &&
      !isOwnTransferMatch(record) &&
      !(ownPendingIds?.has(record.id) ?? false) &&
      !isCardBillPayment(record.description) &&
      !isPayrollCredit(record.description) &&
      !isThirteenthCredit(record.description)
        ? (suggestBankEntryName(record.description, categoryNames)?.name ?? null)
        : null,
    candidates: forMovementPerson(
      record.candidates.filter((candidate) => !isMarkerCandidate(candidate)) as BankSyncCandidate[],
      record.personId,
    ),
    matchedName: record.matchedName,
  };
}

function toDateString(date: Date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Due date of the fatura a purchase belongs to, inferred from the card's due
 * day (taken from the next due date the institution reports). A purchase
 * lands in the first fatura due at least a week after it — purchases in the
 * closing week already belong to the following fatura.
 */
function inferBillDueDate(purchaseDate: string, nextDueDate: string | null): string | null {
  if (!nextDueDate) return null;
  const dueDay = Number(nextDueDate.slice(8, 10));
  const [year, month] = purchaseDate.split("-").map(Number);
  const earliest = shiftDate(purchaseDate, 7);
  for (let offset = 0; offset <= 2; offset += 1) {
    const candidate = dueDateInMonth(year, month + offset, dueDay);
    if (candidate >= earliest) return candidate;
  }
  return dueDateInMonth(year, month + 2, dueDay);
}

function dueDateInMonth(year: number, month: number, dueDay: number) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(dueDay, lastDay);
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

function shiftMonth(month: string, offset: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
}

function shiftDate(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function endOfMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}
