import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  type BankSyncCandidateKind,
  bankSyncDescriptionKey,
  bankSyncEarlyToleranceDays,
  bankSyncLookbackDays,
  bankSyncToleranceDays,
  decideBankSyncMatch,
} from "@openmonetis/domain/bank-sync";
import type {
  BankCardBill,
  BankSyncCandidate,
  BankSyncMatch,
  ConnectBankSyncInput,
} from "@openmonetis/validators/bank-sync";
import { badRequest, notFound } from "../utils/errors";

export type BankSyncConnectionRecord = {
  userId: string;
  clientIdEncrypted: string;
  clientSecretEncrypted: string;
  itemIdsEncrypted: string[];
  lastSyncAt: Date | null;
  lastError: string | null;
};

export type BankSyncMatchRecord = {
  id: string;
  userId: string;
  externalId: string;
  description: string;
  amount: string;
  date: Date;
  status: string;
  candidates: unknown[];
  matchedName: string | null;
};

export type BankSyncRepository = {
  getConnection(userId: string): Promise<BankSyncConnectionRecord | null>;
  upsertConnection(
    data: Omit<BankSyncConnectionRecord, "lastSyncAt" | "lastError">,
  ): Promise<BankSyncConnectionRecord>;
  updateConnectionCredentials(
    userId: string,
    data: Pick<
      BankSyncConnectionRecord,
      "clientIdEncrypted" | "clientSecretEncrypted" | "itemIdsEncrypted"
    >,
  ): Promise<void>;
  deleteConnection(userId: string): Promise<void>;
  updateSyncState(
    userId: string,
    state: { lastSyncAt?: Date; lastError: string | null },
  ): Promise<void>;
  listMatches(
    userId: string,
    statuses: readonly string[],
    limit: number,
  ): Promise<BankSyncMatchRecord[]>;
  findMatch(userId: string, id: string): Promise<BankSyncMatchRecord | null>;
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
    candidates: unknown[];
    matchedName: string | null;
  }): Promise<BankSyncMatchRecord | null>;
  listRules(userId: string): Promise<Array<{ descriptionKey: string; targetName: string }>>;
  upsertRule(userId: string, descriptionKey: string, targetName: string): Promise<void>;
  updateMatch(
    userId: string,
    id: string,
    data: { status: string; matchedName?: string | null },
  ): Promise<BankSyncMatchRecord | null>;
  upsertCardExpenses(userId: string, expenses: BankCardExpenseInput[]): Promise<void>;
  listCardExpenses(userId: string, limit: number): Promise<BankCardExpenseRecord[]>;
};

export type BankCardExpenseInput = {
  externalId: string;
  cardName: string;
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
};

export type BankCardExpense = {
  externalId: string;
  cardName: string;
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
};

export type BankSyncTransactions = {
  listUnpaid(userId: string, month?: string): Promise<Candidate[]>;
  settle(userId: string, candidate: Candidate, date: string, amount: number): Promise<void>;
};

const pluggyBaseUrl = "https://api.pluggy.ai";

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
      const accounts = await pluggyJson<{
        results: Array<{
          id: string;
          type: string;
          name?: string | null;
          marketingName?: string | null;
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
        let path: string | null =
          `/v2/transactions?accountId=${encodeURIComponent(account.id)}&dateFrom=${dateFrom}` +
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
            const description = (row.description ?? row.descriptionRaw ?? "Pagamento").slice(
              0,
              500,
            );
            if (account.type === "CREDIT") {
              // On a card, a positive amount is a purchase; negative is the
              // bill payment or a refund, which never enters as an expense.
              if (row.amount < 0) continue;
              const billId = row.creditCardMetadata?.billId ?? null;
              const pending = row.status === "PENDING";
              cardExpenses.push({
                externalId: row.id,
                cardName,
                description,
                amount: row.amount,
                date: row.date.slice(0, 10),
                status: pending ? "pending" : "posted",
                installmentNumber: row.creditCardMetadata?.installmentNumber ?? null,
                totalInstallments: row.creditCardMetadata?.totalInstallments ?? null,
                // Open bill purchases have no billId yet: group them as the
                // current bill of that card until the bill closes.
                billKey: billId ?? `${account.id}:aberta`,
                billDueDate:
                  (billId ? billDueDates.get(billId) : null) ??
                  account.creditData?.balanceDueDate?.slice(0, 10) ??
                  null,
              });
              continue;
            }
            if (row.status === "PENDING") continue;
            // Internal investment movements are not bill payments.
            if (/resgate rdb|aplicacao rdb|rentab\.invest/i.test(row.description ?? "")) continue;
            debits.push({
              externalId: row.id,
              description,
              amount: Math.abs(row.amount),
              date: row.date.slice(0, 10),
              direction: row.amount < 0 ? "debit" : "credit",
            });
          }
          path = page.next ? `/v2/transactions${page.next}` : null;
        }
      }
    }
    return { debits, cardExpenses };
  },
};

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
    await repository.updateConnectionCredentials(connection.userId, {
      clientIdEncrypted: migrated.clientIdEncrypted,
      clientSecretEncrypted: migrated.clientSecretEncrypted,
      itemIdsEncrypted: migrated.itemIdsEncrypted,
    });
    return migrated;
  }

  async function status(userId: string) {
    const [storedConnection, pending, recent, cardExpenses] = await Promise.all([
      repository.getConnection(userId),
      repository.listMatches(userId, ["pending"], 50),
      repository.listMatches(userId, ["auto", "confirmed"], 10),
      repository.listCardExpenses(userId, 600),
    ]);
    const connection = storedConnection ? await ensureEncrypted(storedConnection) : null;
    return {
      connected: connection !== null,
      itemCount: connection?.itemIdsEncrypted.length ?? 0,
      lastSyncAt: connection?.lastSyncAt?.toISOString() ?? null,
      lastError: connection?.lastError ?? null,
      pending: pending.map(present),
      recent: recent.map(present),
      cardBills: groupCardBills(cardExpenses),
    };
  }

  async function connect(input: ConnectBankSyncInput, userId: string) {
    await repository.upsertConnection({
      userId,
      clientIdEncrypted: encrypt(input.clientId),
      clientSecretEncrypted: encrypt(input.clientSecret),
      itemIdsEncrypted: [...new Set(input.itemIds)].map((itemId) => encrypt(itemId)),
    });
    return sync(userId);
  }

  async function sync(userId: string, month?: string) {
    const storedConnection = await repository.getConnection(userId);
    if (!storedConnection) throw notFound("Bank connection not found", "BANK_SYNC_NOT_CONNECTED");
    const connection = await ensureEncrypted(storedConnection);
    try {
      const today = toDateString(now());
      if (month && month > today.slice(0, 7)) {
        throw badRequest("Escolha um mês até o mês atual.", "BANK_SYNC_INVALID_MONTH");
      }
      // Manual month: read that month's statement, reaching back the early
      // tolerance (bills paid weeks before the due date, e.g. Copel due
      // 20/12 paid 28/11) and forward the normal tolerance for late payments,
      // and reprocess ignored/pending rows. Normal reading keeps the recent
      // lookback window.
      const dateFrom = month
        ? shiftDate(`${month}-01`, -bankSyncEarlyToleranceDays)
        : shiftDate(today, -bankSyncLookbackDays);
      const dateTo = month ? shiftDate(endOfMonth(month), bankSyncToleranceDays) : undefined;
      const read = await gateway.listDebits({
        clientId: decrypt(connection.clientIdEncrypted),
        clientSecret: decrypt(connection.clientSecretEncrypted),
        itemIds: connection.itemIdsEncrypted.map((itemId) => decrypt(itemId)),
        dateFrom,
        dateTo,
      });
      const debits = read.debits.filter(
        (debit) => debit.date >= dateFrom && (!dateTo || debit.date <= dateTo),
      );
      const cardExpenses = read.cardExpenses.filter(
        (expense) => expense.date >= dateFrom && (!dateTo || expense.date <= dateTo),
      );
      if (cardExpenses.length) {
        await repository.upsertCardExpenses(
          userId,
          cardExpenses.map((expense) => ({
            externalId: expense.externalId,
            cardName: expense.cardName,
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
      const known = await repository.knownExternalIds(
        userId,
        debits.map((debit) => debit.externalId),
        month !== undefined,
      );
      const fresh = debits.filter((debit) => !known.has(debit.externalId));
      const candidates = fresh.length ? await transactions.listUnpaid(userId, month) : [];
      const rules = new Map(
        (await repository.listRules(userId)).map((rule) => [rule.descriptionKey, rule.targetName]),
      );
      const reserved = new Set<string>();
      let settled = 0;
      let pending = 0;
      for (const debit of fresh.sort((a, b) => a.date.localeCompare(b.date))) {
        const available = candidates.filter((candidate) => !reserved.has(candidate.id));
        const decision = decideBankSyncMatch(
          debit,
          available,
          rules.get(bankSyncDescriptionKey(debit.description)),
        );
        if (decision.automatic && decision.suggested) {
          const matched = decision.suggested;
          try {
            await transactions.settle(userId, matched, debit.date, debit.amount);
          } catch {
            // One entry refusing settlement must not abort the whole reading:
            // leave it for manual confirmation and keep processing the rest.
            pending += 1;
            const {
              recordId: _r,
              recurringRuleId: _rr,
              kind: _k,
              alreadySettled: _as,
              settledDate: _sd,
              ...candidate
            } = matched;
            await repository.insertMatch(matchData(userId, debit, "pending", [candidate], null));
            continue;
          }
          reserved.add(matched.id);
          settled += 1;
          await repository.upsertRule(
            userId,
            bankSyncDescriptionKey(debit.description),
            matched.name,
          );
          await repository.insertMatch(matchData(userId, debit, "auto", [], matched.name));
        } else if (decision.candidates.length) {
          pending += 1;
          const optionsForUser = decision.candidates
            .slice(0, 5)
            .map(
              ({
                recordId: _r,
                recurringRuleId: _rr,
                kind: _k,
                alreadySettled: _as,
                settledDate: _sd,
                ...candidate
              }) => candidate,
            );
          await repository.insertMatch(matchData(userId, debit, "pending", optionsForUser, null));
        } else {
          await repository.insertMatch(matchData(userId, debit, "ignored", [], null));
        }
      }
      await repository.updateSyncState(userId, { lastSyncAt: now(), lastError: null });
      return {
        read: debits.length,
        settled,
        pending,
        month: month ?? null,
        cardExpenses: cardExpenses.length,
      };
    } catch (error) {
      await repository.updateSyncState(userId, {
        lastError: error instanceof Error ? error.message.slice(0, 300) : "Erro na sincronização",
      });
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
    const suggestedIds = new Set(
      (match.candidates as BankSyncCandidate[]).map((candidate) => candidate.id),
    );
    const candidates = await transactions.listUnpaid(userId, toDateString(match.date).slice(0, 7));
    const suggestedKinds = new Set(
      candidates.filter((candidate) => suggestedIds.has(candidate.id)).map((c) => c.kind),
    );
    const term = normalizeSearch(search ?? "");
    const options = candidates
      .filter((candidate) => !suggestedKinds.size || suggestedKinds.has(candidate.kind))
      .filter((candidate) => !term || normalizeSearch(candidate.name).includes(term))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .slice(0, 50)
      .map(
        ({
          recordId: _r,
          recurringRuleId: _rr,
          kind: _k,
          alreadySettled: _as,
          settledDate: _sd,
          ...candidate
        }) => candidate,
      );
    return { options };
  }

  async function confirm(matchId: string, candidateId: string, userId: string) {
    const match = await repository.findMatch(userId, matchId);
    if (!match || match.status !== "pending")
      throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    const candidates = await transactions.listUnpaid(userId, toDateString(match.date).slice(0, 7));
    const candidate = candidates.find((entry) => entry.id === candidateId);
    if (!candidate) throw notFound("Transaction not found", "TRANSACTION_NOT_FOUND");
    await transactions.settle(
      userId,
      candidate,
      toDateString(match.date),
      Math.abs(Number(match.amount)),
    );
    await repository.upsertRule(userId, bankSyncDescriptionKey(match.description), candidate.name);
    await repository.updateMatch(userId, matchId, {
      status: "confirmed",
      matchedName: candidate.name,
    });
    return status(userId);
  }

  async function ignore(matchId: string, userId: string) {
    const updated = await repository.updateMatch(userId, matchId, { status: "ignored" });
    if (!updated) throw notFound("Pending match not found", "BANK_SYNC_MATCH_NOT_FOUND");
    return status(userId);
  }

  async function disconnect(userId: string) {
    await repository.deleteConnection(userId);
    return status(userId);
  }

  return { status, connect, sync, options: listOptions, confirm, ignore, disconnect };
}

/** Group card purchases by bill, newest bill first, capped for the mobile list. */
function groupCardBills(records: BankCardExpenseRecord[]): BankCardBill[] {
  const bills = new Map<string, BankCardBill>();
  for (const record of records) {
    const key = `${record.cardName}|${record.billKey}`;
    let bill = bills.get(key);
    if (!bill) {
      bill = {
        cardName: record.cardName,
        billKey: record.billKey,
        dueDate: record.billDueDate ? toDateString(record.billDueDate) : null,
        total: 0,
        expenses: [],
      };
      bills.set(key, bill);
    }
    if (!bill.dueDate && record.billDueDate) bill.dueDate = toDateString(record.billDueDate);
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
    });
  }
  return [...bills.values()]
    .map((bill) => ({
      ...bill,
      expenses: bill.expenses.sort((a, b) => b.date.localeCompare(a.date)),
    }))
    .sort((a, b) => (b.dueDate ?? "").localeCompare(a.dueDate ?? ""))
    .slice(0, 6);
}

function matchData(
  userId: string,
  debit: BankDebit,
  status: string,
  candidates: unknown[],
  matchedName: string | null,
) {
  return {
    userId,
    externalId: debit.externalId,
    description: debit.description,
    amount: debit.amount.toFixed(2),
    date: new Date(`${debit.date}T12:00:00.000Z`),
    status,
    candidates,
    matchedName,
  };
}

function present(record: BankSyncMatchRecord): BankSyncMatch {
  return {
    id: record.id,
    description: record.description,
    amount: Math.abs(Number(record.amount)),
    date: toDateString(record.date),
    status: record.status as BankSyncMatch["status"],
    candidates: record.candidates as BankSyncCandidate[],
    matchedName: record.matchedName,
  };
}

function toDateString(date: Date) {
  return date.toISOString().slice(0, 10);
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
