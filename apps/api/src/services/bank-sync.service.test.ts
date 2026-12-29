import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type BankSyncMatchRecord,
  type BankSyncRepository,
  createBankSyncService,
} from "./bank-sync.service";

function setup(
  options: {
    failSettleFor?: string;
    debits?: Array<{
      externalId: string;
      description: string;
      amount: number;
      date: string;
      direction?: "debit" | "credit";
      sourceBank?: string | null;
      payer?: { name?: string | null; documentNumber?: string | null } | null;
      receiver?: { name?: string | null; documentNumber?: string | null } | null;
      accountOwner?: string | null;
    }>;
    schedules?: Array<Record<string, unknown>>;
    cardExpenses?: Array<Record<string, unknown>>;
    ownerNames?: string[];
    owners?: Array<{ id: string; name: string; email?: string | null; role?: string }>;
    /** Per-login statement, keyed by the decrypted item id of that login. */
    debitsByItemId?: Record<
      string,
      Array<{
        externalId: string;
        description: string;
        amount: number;
        date: string;
        direction?: "debit" | "credit";
        sourceBank?: string | null;
        payer?: { name?: string | null; documentNumber?: string | null } | null;
        receiver?: { name?: string | null; documentNumber?: string | null } | null;
        accountOwner?: string | null;
      }>
    >;
    cardExpensesByItemId?: Record<string, Array<Record<string, unknown>>>;
    /** Item ids whose reading fails, to isolate one login's failure. */
    failItemIds?: string[];
    /** Login display identity per auth user id, as the repository joins it. */
    logins?: Record<string, { name: string; email: string }>;
    ownTransfersVisibility?: "hide" | "show" | null;
    seedRules?: Array<{ descriptionKey: string; targetName: string }>;
    seedMatches?: BankSyncMatchRecord[];
    candidates?: Array<{
      id: string;
      name: string;
      amount: number;
      dueDate: string;
      purchaseDate: string;
      recordId: string | null;
      recurringRuleId: string | null;
      kind: "expense" | "income" | "invoice" | "transfer";
      alreadySettled?: boolean;
      settledDate?: string | null;
      settledAmount?: number | null;
      identityNames?: string[];
      personId?: string | null;
      personName?: string | null;
      categoryId?: string | null;
      categoryName?: string | null;
    }>;
  } = {},
) {
  const matches: BankSyncMatchRecord[] = [...(options.seedMatches ?? [])];
  type StoredConnection = Parameters<BankSyncRepository["upsertConnection"]>[0] & {
    lastSyncAt: Date | null;
    lastError: string | null;
  };
  const connections = new Map<string, StoredConnection>();
  let ownTransfersVisibility = options.ownTransfersVisibility ?? null;
  const settled: string[] = [];
  const rules: Array<{ descriptionKey: string; targetName: string }> = [
    ...(options.seedRules ?? []),
  ];
  const cardExpenses: Array<Record<string, unknown> & { externalId: string }> = [];
  const schedules: Array<Record<string, unknown> & { id: string }> = (options.schedules ??
    []) as never;
  const settledAmounts: Array<{ id: string; amount: number; date: string }> = [];
  const settledSources: Array<{ id: string; sourceBank: string | null | undefined }> = [];
  const settledCandidates: Array<Record<string, unknown>> = [];
  const presentConnection = (stored: StoredConnection) => ({
    ...stored,
    ownTransfersVisibility,
    authName: options.logins?.[stored.authUserId]?.name ?? null,
    authEmail: options.logins?.[stored.authUserId]?.email ?? null,
  });
  const repository: BankSyncRepository = {
    async listConnections() {
      return [...connections.values()].map(presentConnection);
    },
    async getConnection(_userId, authUserId) {
      const stored = connections.get(authUserId);
      return stored ? presentConnection(stored) : null;
    },
    async upsertConnection(data) {
      const stored: StoredConnection = { ...data, lastSyncAt: null, lastError: null };
      connections.set(data.authUserId, stored);
      return presentConnection(stored);
    },
    async updateOwnTransfersVisibility(_userId, visibility) {
      ownTransfersVisibility = visibility;
    },
    async updateConnectionCredentials(_userId, authUserId, data) {
      const stored = connections.get(authUserId);
      if (stored) Object.assign(stored, data);
    },
    async deleteConnection(_userId, authUserId) {
      connections.delete(authUserId);
    },
    async updateSyncState(_userId, authUserId, state) {
      const stored = connections.get(authUserId);
      if (!stored) return;
      if (state.lastSyncAt) stored.lastSyncAt = state.lastSyncAt;
      stored.lastError = state.lastError;
    },
    async listMatches(_userId, statuses) {
      return matches.filter((match) => statuses.includes(match.status));
    },
    async listUserIgnoredMatches(_userId, limit, offset = 0) {
      return matches
        .filter(
          (match) => match.status === "ignored" && match.matchedName === "Ignorado pelo usuário",
        )
        .slice(offset, offset + limit);
    },
    async findMatch(_userId, id) {
      return matches.find((match) => match.id === id) ?? null;
    },
    async knownExternalIds(_userId, ids, reprocessPending = false) {
      return new Set(
        matches
          .filter(
            (match) =>
              match.matchedName === "Ignorado pelo usuário" ||
              (match.status !== "ignored" && !(reprocessPending && match.status === "pending")),
          )
          .map((match) => match.externalId)
          .filter((id) => ids.includes(id)),
      );
    },
    async insertMatch(data) {
      const existing = matches.find((match) => match.externalId === data.externalId);
      if (existing) {
        Object.assign(existing, data);
        return existing;
      }
      const record = { ...data, id: `match-${matches.length + 1}` };
      matches.push(record);
      return record;
    },
    async listRules() {
      return rules;
    },
    async upsertRule(_userId, descriptionKey, targetName) {
      rules.push({ descriptionKey, targetName });
    },
    async deleteRule(_userId, descriptionKey) {
      for (let index = rules.length - 1; index >= 0; index -= 1) {
        if (rules[index]?.descriptionKey === descriptionKey) rules.splice(index, 1);
      }
    },
    async upsertCardExpenses(userId, expenses) {
      for (const expense of expenses) {
        const existing = cardExpenses.find((entry) => entry.externalId === expense.externalId);
        if (existing) Object.assign(existing, expense);
        else cardExpenses.push({ ...expense, id: `card-${cardExpenses.length + 1}`, userId });
      }
    },
    async listCardExpenses() {
      return cardExpenses as never;
    },
    async listIncomeSchedules() {
      return schedules as never;
    },
    async insertIncomeSchedule(data) {
      const record = { ...data, id: `schedule-${schedules.length + 1}` };
      schedules.push(record as never);
      return record as never;
    },
    async updateIncomeSchedule(_userId, id, data) {
      const record = schedules.find((entry) => entry.id === id);
      if (!record) return null;
      Object.assign(record, data);
      return record as never;
    },
    async deleteIncomeSchedule(_userId, id) {
      const index = schedules.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      schedules.splice(index, 1);
      return true;
    },
    async updateMatchSources(_userId, sources) {
      for (const source of sources) {
        const match = matches.find((entry) => entry.externalId === source.externalId);
        if (match) {
          if (source.sourceBank) match.sourceBank = source.sourceBank;
          if (source.personId) match.personId = source.personId;
        }
      }
    },
    async updateMatch(_userId, id, data) {
      const match = matches.find((entry) => entry.id === id);
      if (!match) return null;
      Object.assign(match, data);
      return match;
    },
  };
  const service = createBankSyncService(
    repository,
    {
      async listUnpaid() {
        if (options.candidates) return options.candidates;
        return [
          {
            id: "rule-1:2026-12-20",
            name: "Energia",
            amount: 150,
            dueDate: "2026-12-20",
            purchaseDate: "2026-12-20",
            recordId: null,
            recurringRuleId: "rule-1",
            kind: "expense" as const,
          },
          {
            id: "a",
            name: "Aluguel",
            amount: 200,
            dueDate: "2026-12-20",
            purchaseDate: "2026-12-20",
            recordId: "a",
            recurringRuleId: null,
            kind: "expense" as const,
          },
          {
            id: "c",
            name: "Internet",
            amount: 999,
            dueDate: "2026-12-10",
            purchaseDate: "2026-12-10",
            recordId: "c",
            recurringRuleId: null,
            kind: "expense" as const,
          },
          {
            id: "b",
            name: "Condominio",
            amount: 200,
            dueDate: "2026-12-20",
            purchaseDate: "2026-12-20",
            recordId: "b",
            recurringRuleId: null,
            kind: "expense" as const,
          },
        ];
      },
      async listOwnerNames() {
        return options.ownerNames ?? [];
      },
      async listOwners() {
        return options.owners ?? [];
      },
      async settle(_userId, candidate, date, amount, sourceBank) {
        if (candidate.id === options.failSettleFor) throw new Error("Invalid settlement");
        settled.push(candidate.id);
        settledAmounts.push({ id: candidate.id, amount, date });
        settledSources.push({ id: candidate.id, sourceBank });
        settledCandidates.push({ ...candidate });
      },
    },
    {
      secret: "test-secret-with-at-least-32-characters",
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      gateway: {
        async listDebits(input: { itemIds: string[] }) {
          if (input.itemIds.some((itemId) => options.failItemIds?.includes(itemId))) {
            throw new Error("Credenciais inválidas no provedor");
          }
          if (options.debitsByItemId || options.cardExpensesByItemId) {
            return {
              debits: input.itemIds.flatMap(
                (itemId) => options.debitsByItemId?.[itemId] ?? [],
              ) as never,
              cardExpenses: input.itemIds.flatMap(
                (itemId) => options.cardExpensesByItemId?.[itemId] ?? [],
              ) as never,
            };
          }
          return {
            cardExpenses: (options.cardExpenses as never) ?? [
              {
                externalId: "card-tx-1",
                cardName: "Banco A",
                description: "MERCADO LIVRE",
                amount: 120.5,
                date: "2026-12-10",
                status: "posted" as const,
                installmentNumber: 2,
                totalInstallments: 6,
                billKey: "bill-2026-12",
                billDueDate: "2026-12-20",
              },
              {
                externalId: "card-tx-2",
                cardName: "Banco A",
                description: "FARMACIA",
                amount: 79.5,
                date: "2026-12-21",
                status: "pending" as const,
                installmentNumber: null,
                totalInstallments: null,
                billKey: "acc-1:aberta",
                billDueDate: "2027-01-20",
              },
            ],
            debits: options.debits ?? [
              {
                externalId: "tx-1",
                description: "PAGAMENTO ENERGIA ELETRICA",
                amount: 150,
                date: "2026-12-20",
              },
              { externalId: "tx-2", description: "PAGAMENTO", amount: 200, date: "2026-12-20" },
              { externalId: "tx-3", description: "MERCADO", amount: 87.5, date: "2026-12-21" },
            ],
          };
        },
      },
    },
  );
  return {
    service,
    matches,
    settled,
    settledAmounts,
    settledSources,
    settledCandidates,
    schedules,
    rules,
    getConnection: (authUserId?: string) =>
      authUserId ? (connections.get(authUserId) ?? null) : ([...connections.values()][0] ?? null),
    getConnections: () => [...connections.values()],
    cardExpenseRows: cardExpenses,
    setConnection: (
      value:
        | (Omit<Parameters<BankSyncRepository["upsertConnection"]>[0], "authUserId"> & {
            authUserId?: string;
            lastSyncAt?: Date | null;
            lastError?: string | null;
          })
        | null,
    ) => {
      connections.clear();
      if (value) {
        connections.set(value.authUserId ?? "user-1", {
          ...value,
          authUserId: value.authUserId ?? "user-1",
          lastSyncAt: value.lastSyncAt ?? null,
          lastError: value.lastError ?? null,
        });
      }
    },
  };
}

describe("bank sync service", () => {
  it("settles the clear match and asks about the ambiguous and the unmapped ones", async () => {
    const { service, settled, getConnection } = setup();
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.deepEqual(result, {
      read: 3,
      settled: 1,
      pending: 2,
      month: null,
      cardExpenses: 2,
      failedConnections: 0,
    });
    assert.deepEqual(settled, ["rule-1:2026-12-20"]);
    const stored = getConnection();
    assert.ok(stored);
    for (const value of [
      stored.clientIdEncrypted,
      stored.clientSecretEncrypted,
      ...stored.itemIdsEncrypted,
    ]) {
      assert.ok(value.startsWith("v1."), "credential stored encrypted");
    }
    assert.ok(!JSON.stringify(stored).includes("client-id-123"));
    assert.ok(!JSON.stringify(stored).includes("client-secret-123"));
    assert.ok(!JSON.stringify(stored).includes("item-123456"));

    const status = await service.status("user-1");
    assert.equal(status.pending.length, 2);
    assert.equal(status.pending[0]?.candidates.length, 2);
    // Card purchases live inside the card lançamento, not in Integrações:
    // fatura (total, installment), while a non-card entry gets none.
    assert.ok(!("cardBills" in status));
    const december = await service.cardBill("user-1", {
      name: "Cartão principal",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 120.5,
      personName: "João",
    });
    assert.equal(december.bill?.dueDate, "2026-12-20");
    assert.equal(december.bill?.total, 120.5);
    assert.equal(december.bill?.expenses[0]?.installmentNumber, 2);
    assert.equal(december.bill?.expenses[0]?.totalInstallments, 6);
    const january = await service.cardBill("user-1", {
      name: "Cartão principal",
      period: "2027-01",
      dueDate: "2027-01-20",
      amount: 1,
      personName: "João",
    });
    assert.equal(january.bill?.expenses[0]?.status, "pending");
    const notCard = await service.cardBill("user-1", {
      name: "Energia",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 120.5,
    });
    assert.equal(notCard.bill, null);

    const confirmed = await service.confirm(status.pending[0]!.id, ["b"], "user-1");
    assert.equal(confirmed.pending.length, 1);
    assert.deepEqual(settled, ["rule-1:2026-12-20", "b"]);
  });

  it("shows the closed fatura when purchases have no billId (legacy aberta group)", async () => {
    const legacy = (externalId: string, date: string, amount: number, status = "posted") => ({
      externalId,
      cardName: "Banco A",
      description: "COMPRA",
      amount,
      date,
      status,
      installmentNumber: null,
      totalInstallments: null,
      billKey: "acc-1:aberta",
      billDueDate: "2027-01-01",
    });
    const { service } = setup({
      debits: [],
      cardExpenses: [
        legacy("c1", "2026-11-10", 1000),
        legacy("c2", "2026-11-20", 1590),
        legacy("c3", "2026-12-10", 300, "pending"),
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const december = await service.cardBill("user-1", {
      name: "Cartão principal",
      period: "2026-12",
      dueDate: "2026-12-21",
      amount: 2590,
      personName: "João",
    });
    assert.equal(december.bill?.dueDate, "2026-12-01");
    assert.equal(december.bill?.total, 2590);
    assert.equal(december.bill?.expenses.length, 2);
    const january = await service.cardBill("user-1", {
      name: "Cartão principal",
      period: "2027-01",
      dueDate: "2027-01-21",
      amount: 1,
      personName: "João",
    });
    assert.equal(january.bill?.total, 300);
  });

  it("flags a non-installment purchase repeated at the same amount in another cycle", async () => {
    const expense = (
      externalId: string,
      description: string,
      amount: number,
      date: string,
      dueDate: string,
      installmentNumber: number | null = null,
      totalInstallments: number | null = null,
    ) => ({
      externalId,
      cardName: "Banco A",
      description,
      amount,
      date,
      status: "posted" as const,
      installmentNumber,
      totalInstallments,
      billKey: `acc-1:ciclo-${dueDate}`,
      billDueDate: dueDate,
    });
    const { service } = setup({
      debits: [],
      cardExpenses: [
        expense("sub-nov", "STREAMING EXEMPLO - DOCTO: 111", 29.9, "2026-11-10", "2026-11-20"),
        expense("sub-dec", "STREAMING EXEMPLO - DOCTO: 222", 29.9, "2026-12-10", "2026-12-20"),
        expense("parcel-dec", "LOJA EXEMPLO", 100, "2026-12-11", "2026-12-20", 2, 3),
        expense("parcel-nov", "LOJA EXEMPLO", 100, "2026-11-11", "2026-11-20", 1, 3),
        expense("market-dec", "MERCADO EXEMPLO", 80, "2026-12-12", "2026-12-20"),
        expense("market-nov", "MERCADO EXEMPLO", 95.5, "2026-11-12", "2026-11-20"),
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const december = await service.cardBill("user-1", {
      name: "Cartão principal",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 209.9,
      personName: "João",
    });
    const byDescription = new Map(
      december.bill?.expenses.map((item) => [item.description, item.recurringSubscription]),
    );
    assert.equal(byDescription.get("STREAMING EXEMPLO - DOCTO: 222"), true);
    assert.equal(byDescription.get("LOJA EXEMPLO"), false);
    assert.equal(byDescription.get("MERCADO EXEMPLO"), false);
  });

  it("never shows one person's card fatura inside the other person's card entry", async () => {
    const joao = "11111111-1111-4111-8111-111111111111";
    const maria = "22222222-2222-4222-8222-222222222222";
    const entry = (id: string, name: string, amount: number, personId: string) => ({
      id,
      name,
      amount,
      dueDate: "2026-12-20",
      purchaseDate: "2026-12-20",
      recordId: id,
      recurringRuleId: null,
      kind: "invoice" as const,
      personId,
      personName: name.replace("Cartão ", ""),
      identityNames: ["Banco Alfa"],
    });
    const expense = (externalId: string, account: string, ownerName: string, amount: number) => ({
      externalId,
      cardName: "Banco Alfa",
      sourceBank: "Banco Alfa",
      ownerName,
      description: "COMPRA",
      amount,
      date: "2026-12-10",
      status: "posted" as const,
      installmentNumber: null,
      totalInstallments: null,
      billKey: `${account}:ciclo-2026-12-20`,
      billDueDate: "2026-12-20",
    });
    const { service } = setup({
      debits: [],
      owners: [
        { id: joao, name: "João Silva" },
        { id: maria, name: "Maria Souza" },
      ],
      candidates: [entry("a", "Cartão João", 500, joao), entry("b", "Cartão Maria", 900, maria)],
      cardExpenses: [expense("c1", "acc-1", "João Silva", 500)],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const own = await service.cardBill("user-1", {
      name: "Cartão João",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 500,
      personName: "João",
      personId: joao,
      accountName: "Banco Alfa",
    });
    assert.equal(own.bill?.total, 500);
    assert.equal(own.bill?.personId, joao);
    // Same institution and month, different person and total: not hers.
    const other = await service.cardBill("user-1", {
      name: "Cartão Maria",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 900,
      personName: "Maria",
      personId: maria,
      accountName: "Banco Alfa",
    });
    assert.equal(other.bill, null);
    // Entry registered under the other person but named for her: the name
    // identity still keeps his fatura out of her entry.
    const misregistered = await service.cardBill("user-1", {
      name: "Cartão Maria",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 900,
      personName: "João",
      personId: joao,
      accountName: "Banco Alfa João",
    });
    assert.equal(misregistered.bill, null);

    // Both cards connected at the same institution: totals stay separate.
    const both = setup({
      debits: [],
      owners: [
        { id: joao, name: "João Silva" },
        { id: maria, name: "Maria Souza" },
      ],
      candidates: [entry("a", "Cartão João", 500, joao), entry("b", "Cartão Maria", 900, maria)],
      cardExpenses: [
        expense("c1", "acc-1", "João Silva", 500),
        expense("c2", "acc-2", "Maria Souza", 900),
      ],
    });
    await both.service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const hers = await both.service.cardBill("user-1", {
      name: "Cartão Maria",
      period: "2026-12",
      dueDate: "2026-12-20",
      amount: 900,
      personName: "Maria",
      personId: maria,
      accountName: "Banco Alfa",
    });
    assert.equal(hers.bill?.total, 900);
    assert.equal(hers.bill?.personId, maria);
  });

  it("lets the user pick any existing entry, not only the suggested ones, and learns it", async () => {
    const { service, settled, rules } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    const pending = status.pending[0];
    assert.ok(pending);
    assert.ok(!pending.candidates.some((candidate) => candidate.id === "c"));
    const found = await service.options(pending.id, "user-1", "inter");
    assert.deepEqual(
      found.options.map((option) => option.id),
      ["c"],
    );
    const all = await service.options(pending.id, "user-1");
    assert.ok(all.options.some((option) => option.id === "a"));
    assert.ok(all.options.some((option) => option.id === "c"));
    const confirmed = await service.confirm(pending.id, ["c"], "user-1");
    assert.equal(confirmed.pending.length, 1);
    assert.deepEqual(settled, ["rule-1:2026-12-20", "c"]);
    assert.ok(rules.some((rule) => rule.targetName === "Internet"));
  });

  it("re-encrypts legacy plaintext credentials on first read", async () => {
    const { service, getConnection, setConnection } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const encryptedSecret = getConnection()!.clientSecretEncrypted;
    // Simulate a row saved before client ID / item IDs were encrypted.
    setConnection({
      userId: "user-1",
      clientIdEncrypted: "client-id-123",
      clientSecretEncrypted: encryptedSecret,
      itemIdsEncrypted: ["item-123456"],
    });
    await service.status("user-1");
    const migrated = getConnection()!;
    assert.ok(migrated.clientIdEncrypted.startsWith("v1."));
    assert.ok(migrated.itemIdsEncrypted[0]?.startsWith("v1."));
    assert.ok(!JSON.stringify(migrated).includes("client-id-123"));
    assert.ok(!JSON.stringify(migrated).includes("item-123456"));
    // Sync still works after migration (gateway receives decrypted values).
    const again = await service.sync("user-1");
    assert.equal(again.read, 3);
  });

  it("one refused settlement becomes pending instead of aborting the reading", async () => {
    const { service, settled } = setup({ failSettleFor: "rule-1:2026-12-20" });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.read, 3);
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 3);
    assert.deepEqual(settled, []);
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 3);
  });

  it("does not settle the same bank debit twice", async () => {
    const { service, settled } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const again = await service.sync("user-1");
    assert.deepEqual(again, {
      read: 3,
      settled: 0,
      pending: 0,
      month: null,
      cardExpenses: 2,
      failedConnections: 0,
    });
    assert.equal(settled.length, 1);
  });

  it("registers a new name for an unmapped gasto and learns the description", async () => {
    const { service, settled, rules } = setup({
      debits: [
        {
          externalId: "named-1",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 000001",
          amount: 45,
          date: "2026-12-18",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.pending, 1);
    const status = await service.status("user-1");
    const named = await service.confirmNamed(status.pending[0]!.id, "Mercado", "user-1");
    assert.equal(named.pending.length, 0);
    assert.equal(named.recent[0]?.matchedName, "Mercado");
    assert.ok(settled.some((id) => id.startsWith("named:")));
    assert.ok(rules.some((rule) => rule.targetName === "Mercado"));
  });

  it("linking one pending movement also links equal pending cases", async () => {
    const pendingMatch = (
      id: string,
      description: string,
      amount: string,
      date: string,
    ): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "debit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled, settledAmounts } = setup({
      seedMatches: [
        pendingMatch("eq-dec", "BOLETO CONDOMINIO - DOCTO: 000001", "200.00", "2026-12-20"),
        pendingMatch("eq-nov", "BOLETO CONDOMINIO - DOCTO: 000002", "195.00", "2026-11-20"),
        pendingMatch("eq-other", "BOLETO INTERNET - DOCTO: 000003", "99.00", "2026-12-10"),
      ],
      candidates: [
        {
          id: "cond-dec",
          name: "Condominio",
          amount: 200,
          dueDate: "2026-12-20",
          purchaseDate: "2026-12-20",
          recordId: "cond-dec",
          recurringRuleId: null,
          kind: "expense",
        },
        {
          id: "cond-nov",
          name: "Condominio",
          amount: 200,
          dueDate: "2026-11-20",
          purchaseDate: "2026-11-20",
          recordId: "cond-nov",
          recurringRuleId: null,
          kind: "expense",
        },
      ],
    });
    const result = await service.confirm("eq-dec", ["cond-dec"], "user-1");
    assert.deepEqual(settled.sort(), ["cond-dec", "cond-nov"]);
    assert.equal(settledAmounts.find((entry) => entry.id === "cond-nov")?.amount, 195);
    assert.deepEqual(
      result.pending.map((match) => match.id),
      ["eq-other"],
    );
  });

  it("naming one pending movement also names equal pending cases", async () => {
    const pendingMatch = (
      id: string,
      description: string,
      amount: string,
      date: string,
    ): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "debit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled, settledAmounts } = setup({
      seedMatches: [
        pendingMatch(
          "named-dec",
          "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 000001",
          "45.00",
          "2026-12-18",
        ),
        pendingMatch(
          "named-nov",
          "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 000002",
          "40.00",
          "2026-11-18",
        ),
        pendingMatch(
          "named-other",
          "COMPRA CARTAO - OUTRA LOJA - DOCTO: 000003",
          "30.00",
          "2026-12-19",
        ),
      ],
    });
    const result = await service.confirmNamed("named-dec", "Mercado", "user-1");
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 2);
    assert.deepEqual(
      settledAmounts.map((entry) => entry.amount).sort((a, b) => a - b),
      [40, 45],
    );
    assert.deepEqual(
      result.pending.map((match) => match.id),
      ["named-other"],
    );
    assert.ok(result.recent.every((match) => match.matchedName === "Mercado"));
  });

  it("suggests Padaria for a panificadora and naming it propagates with category hints", async () => {
    const pendingMatch = (
      id: string,
      description: string,
      amount: string,
      date: string,
      extra: Partial<BankSyncMatchRecord> = {},
    ): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "debit",
      sourceBank: "Banco Alfa",
      personId: "person-1",
      candidates: [],
      matchedName: null,
      ...extra,
    });
    const { service, settled, settledCandidates, rules } = setup({
      candidates: [],
      debits: [],
      cardExpenses: [],
      ownTransfersVisibility: "show",
      seedMatches: [
        pendingMatch(
          "bakery-dec",
          "COMPRA CARTAO - PANIFICADORA EXEMPLO - DOCTO: 000001",
          "32.50",
          "2026-12-18",
        ),
        pendingMatch(
          "bakery-nov",
          "COMPRA CARTAO - PANIFICADORA EXEMPLO - DOCTO: 000002",
          "28.00",
          "2026-11-18",
        ),
        pendingMatch(
          "bakery-other-person",
          "COMPRA CARTAO - PANIFICADORA EXEMPLO - DOCTO: 000003",
          "30.00",
          "2026-12-19",
          { personId: "person-2" },
        ),
        pendingMatch("bill-payment", "PAGAMENTO FATURA CARTAO PADARIA", "500.00", "2026-12-20"),
        pendingMatch("payroll", "CREDITO SALARIO PADARIA", "3000.00", "2026-12-20", {
          direction: "credit",
        }),
        pendingMatch("own-transfer", "PIX ENVIADO PADARIA", "100.00", "2026-12-20", {
          candidates: [{ ownTransfer: true }],
        }),
      ],
    });
    const status = await service.status("user-1");
    const byId = new Map(status.pending.map((match) => [match.id, match]));
    assert.equal(byId.get("bakery-dec")?.suggestedName, "Padaria");
    assert.equal(byId.get("bill-payment")?.suggestedName, null);
    assert.equal(byId.get("payroll")?.suggestedName, null);
    assert.equal(byId.get("own-transfer")?.suggestedName, null);

    const result = await service.confirmNamed("bakery-dec", "Padaria", "user-1");
    // The equal pending of the same person propagated; the other person's
    // identical description did not cross over.
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 2);
    assert.ok(result.pending.some((match) => match.id === "bakery-other-person"));
    assert.ok(rules.some((rule) => rule.targetName === "Padaria"));
    for (const candidate of settledCandidates) {
      assert.equal(candidate.name, "Padaria");
      assert.deepEqual(candidate.categoryNames, ["Padaria"]);
      assert.deepEqual(candidate.parentCategoryNames, ["Alimentação"]);
      assert.match(String(candidate.statementDescription), /PANIFICADORA EXEMPLO/);
      assert.equal(candidate.personId, "person-1");
    }
  });

  it("naming one pending movement also names the same store worded differently", async () => {
    const pendingMatch = (
      id: string,
      description: string,
      amount: string,
      date: string,
    ): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "debit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled } = setup({
      seedMatches: [
        pendingMatch(
          "store-debit",
          "Compra no débito - Supermercado Exemplo",
          "80.00",
          "2026-12-18",
        ),
        pendingMatch(
          "store-pix",
          "Pix enviado - SUPERMERCADOS EXEMPLO LTDA",
          "65.00",
          "2026-12-19",
        ),
        pendingMatch(
          "store-other-bank",
          "COMPRA CARTAO DEBITO SUPERMERCADO EXEMPLO CIDADE ALTA",
          "70.00",
          "2026-12-20",
        ),
        pendingMatch(
          "store-different",
          "Compra no débito - Mercado Vizinho",
          "50.00",
          "2026-12-20",
        ),
      ],
    });
    const result = await service.confirmNamed("store-debit", "Mercado", "user-1");
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 3);
    assert.deepEqual(
      result.pending.map((match) => match.id),
      ["store-different"],
    );
  });

  it("opening status resolves a stuck pending of an already named store", async () => {
    const base = {
      userId: "user-1",
      direction: "debit" as const,
      sourceBank: null,
      matchedName: null,
    };
    const { service, settled } = setup({
      candidates: [],
      debits: [],
      cardExpenses: [],
      seedRules: [{ descriptionKey: "compra cartao supermercado exemplo", targetName: "Mercado" }],
      seedMatches: [
        {
          ...base,
          id: "named-before",
          externalId: "named-before",
          description: "COMPRA CARTAO - SUPERMERCADO EXEMPLO",
          amount: "80.00",
          date: new Date("2026-12-18T12:00:00.000Z"),
          status: "confirmed",
          candidates: [{ namedNew: true }],
          matchedName: "Mercado",
        },
        {
          ...base,
          id: "stuck-pending",
          externalId: "stuck-pending",
          description: "Pix enviado - SUPERMERCADOS EXEMPLO LTDA",
          amount: "65.00",
          date: new Date("2026-12-19T12:00:00.000Z"),
          status: "pending",
          candidates: [],
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.deepEqual(status.pending, []);
    assert.ok(settled.includes("named:stuck-pending"));
    assert.ok(status.recent.some((match) => match.matchedName === "Mercado"));
  });

  it("naming one pending also names the equal one with a different document number", async () => {
    const pendingMatch = (
      id: string,
      description: string,
      amount: string,
      date: string,
    ): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "debit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled } = setup({
      seedMatches: [
        pendingMatch(
          "store-docto-a",
          "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 111111",
          "80.00",
          "2026-12-18",
        ),
        pendingMatch(
          "store-docto-b",
          "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 2222",
          "65.00",
          "2026-12-19",
        ),
        pendingMatch(
          "store-docto-other",
          "COMPRA CARTAO VISA - ATACADO EXEMPLO4 - DOCTO: 111111",
          "50.00",
          "2026-12-19",
        ),
      ],
    });
    const result = await service.confirmNamed("store-docto-a", "Mercado", "user-1");
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 2);
    assert.deepEqual(
      result.pending.map((match) => match.id),
      ["store-docto-other"],
    );
  });

  it("opening status resolves a stuck pending whose legacy rule carries a document number", async () => {
    const base = {
      userId: "user-1",
      direction: "debit" as const,
      sourceBank: null,
      matchedName: null,
    };
    const { service, settled } = setup({
      candidates: [],
      debits: [],
      cardExpenses: [],
      // Rule stored by an older version, document number included.
      seedRules: [
        {
          descriptionKey: "compra cartao visa atacado exemplo docto 111111",
          targetName: "Mercado",
        },
      ],
      seedMatches: [
        {
          ...base,
          id: "named-docto-before",
          externalId: "named-docto-before",
          description: "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 111111",
          amount: "80.00",
          date: new Date("2026-12-18T12:00:00.000Z"),
          status: "confirmed",
          candidates: [{ namedNew: true }],
          matchedName: "Mercado",
        },
        {
          ...base,
          id: "stuck-docto-pending",
          externalId: "stuck-docto-pending",
          description: "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 2222",
          amount: "65.00",
          date: new Date("2026-12-19T12:00:00.000Z"),
          status: "pending",
          candidates: [],
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.deepEqual(status.pending, []);
    assert.ok(settled.includes("named:stuck-docto-pending"));
  });

  it("opening status settles a stuck pending learned for a waiting entry, legacy rule included", async () => {
    const base = {
      userId: "user-1",
      direction: "debit" as const,
      sourceBank: null,
      matchedName: null,
    };
    const { service, settled } = setup({
      debits: [],
      cardExpenses: [],
      seedRules: [
        {
          descriptionKey: "compra cartao visa atacado exemplo docto 111111",
          targetName: "Mercado",
        },
      ],
      candidates: [
        {
          id: "mercado-esperando",
          name: "Mercado",
          amount: 70,
          dueDate: "2026-12-19",
          purchaseDate: "2026-12-19",
          recordId: "mercado-esperando",
          recurringRuleId: null,
          kind: "expense" as const,
        },
      ],
      seedMatches: [
        {
          ...base,
          id: "stuck-learned-pending",
          externalId: "stuck-learned-pending",
          description: "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 2222",
          amount: "65.00",
          date: new Date("2026-12-19T12:00:00.000Z"),
          status: "pending",
          candidates: [],
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.deepEqual(status.pending, []);
    assert.ok(settled.includes("mercado-esperando"));
  });

  it("naming several different stores with the same name creates one entry each", async () => {
    const pendingMatch = (
      id: string,
      description: string,
      amount: string,
      date: string,
    ): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "debit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled, settledAmounts } = setup({
      seedMatches: [
        pendingMatch("store-a", "COMPRA CARTAO - MERCADO ALFA", "80.00", "2026-12-10"),
        pendingMatch("store-b", "COMPRA CARTAO - SUPERMERCADO BETA", "120.00", "2026-12-15"),
        pendingMatch("store-c", "PIX ENVIADO - ATACADAO GAMA", "200.00", "2026-12-20"),
      ],
    });
    await service.confirmNamed("store-a", "Mercado", "user-1");
    await service.confirmNamed("store-b", "Mercado", "user-1");
    const result = await service.confirmNamed("store-c", "Mercado", "user-1");
    assert.equal(result.pending.length, 0);
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 3);
    assert.deepEqual(
      settledAmounts.map((entry) => entry.amount).sort((a, b) => a - b),
      [80, 120, 200],
    );
    assert.ok(result.recent.every((match) => match.matchedName === "Mercado"));
  });

  it("next occurrence auto-creates even when a settled same-named entry exists", async () => {
    const { service, settled } = setup({
      seedRules: [{ descriptionKey: "compra cartao loja exemplo docto", targetName: "Mercado" }],
      seedMatches: [
        {
          id: "match-old-named",
          userId: "user-1",
          externalId: "named-0",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 111111",
          amount: "45.00",
          date: new Date("2026-12-05T12:00:00.000Z"),
          status: "confirmed",
          direction: "debit",
          sourceBank: null,
          candidates: [{ namedNew: true }],
          matchedName: "Mercado",
        },
      ],
      candidates: [
        {
          id: "mercado-anterior",
          name: "Mercado",
          amount: 45,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
          recordId: "mercado-anterior",
          recurringRuleId: null,
          kind: "expense" as const,
          alreadySettled: true,
          settledDate: "2026-12-05",
          settledAmount: 45,
        },
      ],
      debits: [
        {
          externalId: "named-3",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 222222",
          amount: 60,
          date: "2026-12-20",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.ok(settled.some((id) => id.startsWith("named:")));
    assert.ok(!settled.includes("mercado-anterior"));
  });

  it("confirming twice is idempotent and never creates the named entry twice", async () => {
    const { service, settled } = setup({
      debits: [
        {
          externalId: "named-retry",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 000001",
          amount: 19.9,
          date: "2026-12-18",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const pending = (await service.status("user-1")).pending[0]!;
    await service.confirmNamed(pending.id, "Mercado", "user-1");
    const again = await service.confirmNamed(pending.id, "Mercado", "user-1");
    assert.equal(again.pending.length, 0);
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 1);
    // Confirm/ignore on the resolved match also succeed instead of erroring.
    await service.confirm(pending.id, ["a"], "user-1");
    await service.ignore(pending.id, "user-1");
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 1);
  });

  it("linking to an entry already settled elsewhere explains in Portuguese", async () => {
    const { service } = setup({
      debits: [
        { externalId: "tx-stale", description: "MERCADO", amount: 87.5, date: "2026-12-21" },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const pending = (await service.status("user-1")).pending[0]!;
    await assert.rejects(
      service.confirm(pending.id, ["ja-baixado:2026-12-20"], "user-1"),
      /já foi baixado por outra movimentação/,
    );
  });

  it("next occurrence of a named description enters alone with that name", async () => {
    const { service, settled, settledAmounts } = setup({
      seedRules: [{ descriptionKey: "compra cartao loja exemplo docto", targetName: "Mercado" }],
      seedMatches: [
        {
          id: "match-old-named",
          userId: "user-1",
          externalId: "named-0",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 111111",
          amount: "45.00",
          date: new Date("2026-12-05T12:00:00.000Z"),
          status: "confirmed",
          direction: "debit",
          sourceBank: null,
          candidates: [{ namedNew: true }],
          matchedName: "Mercado",
        },
      ],
      debits: [
        {
          externalId: "named-2",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 999999",
          amount: 52.5,
          date: "2026-12-20",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.ok(settled.some((id) => id.startsWith("named:")));
    assert.equal(settledAmounts[0]?.amount, 52.5);
    const status = await service.status("user-1");
    assert.equal(status.recent[0]?.matchedName, "Mercado");
  });

  it("named receipt linked to an entry auto-creates the next similar receipt on opening", async () => {
    const base = {
      userId: "user-1",
      direction: "credit" as const,
      sourceBank: "Banco Alfa",
      personId: "person-1",
    };
    const { service, settled, settledCandidates, settledSources } = setup({
      candidates: [],
      debits: [],
      cardExpenses: [],
      seedRules: [{ descriptionKey: "marina exemplo", targetName: "Assinatura compartilhada" }],
      seedMatches: [
        {
          ...base,
          id: "receipt-before",
          externalId: "receipt-before",
          description: "PIX RECEBIDO MARINA EXEMPLO 123456",
          amount: "25.00",
          date: new Date("2026-11-10T12:00:00.000Z"),
          status: "confirmed",
          candidates: [],
          matchedName: "Assinatura compartilhada",
        },
        {
          ...base,
          id: "receipt-next",
          externalId: "receipt-next",
          description: "12 PIX RECEBIDO MARINA EXEMPLO COD 98765",
          amount: "27.50",
          date: new Date("2026-12-12T12:00:00.000Z"),
          status: "pending",
          candidates: [],
          matchedName: null,
        },
        {
          ...base,
          id: "receipt-different-amount",
          externalId: "receipt-different-amount",
          description: "PIX RECEBIDO MARINA EXEMPLO 3456",
          amount: "60.00",
          date: new Date("2026-12-12T12:00:00.000Z"),
          status: "pending",
          candidates: [],
          matchedName: null,
        },
        {
          ...base,
          id: "receipt-other-person",
          externalId: "receipt-other-person",
          description: "PIX RECEBIDO MARINA EXEMPLO 4567",
          amount: "25.00",
          date: new Date("2026-12-11T12:00:00.000Z"),
          status: "pending",
          personId: "person-2",
          candidates: [],
          matchedName: null,
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.deepEqual(status.pending.map((match) => match.id).sort(), [
      "receipt-different-amount",
      "receipt-other-person",
    ]);
    assert.ok(settled.includes("named:receipt-next"));
    const created = settledCandidates.find((candidate) => candidate.id === "named:receipt-next");
    assert.equal(created?.name, "Assinatura compartilhada");
    assert.equal(created?.kind, "income");
    assert.equal(created?.personId, "person-1");
    assert.equal(
      settledSources.find((entry) => entry.id === "named:receipt-next")?.sourceBank,
      "Banco Alfa",
    );
    // Opening again never duplicates the auto-created receipt.
    await service.status("user-1");
    assert.equal(settled.filter((id) => id === "named:receipt-next").length, 1);
  });

  it("confirming a named receipt teaches the next reading, sender included", async () => {
    const debits: Array<Record<string, unknown>> = [
      {
        externalId: "receipt-first",
        description: "PIX RECEBIDO 123456",
        amount: 25,
        date: "2026-11-10",
        direction: "credit",
        sourceBank: "Banco Alfa",
        payer: { name: "Marina Exemplo", documentNumber: "00000000000" },
        accountOwner: "João",
      },
    ];
    const { service, settled, settledCandidates, matches } = setup({
      candidates: [
        {
          id: "assinatura-nov",
          name: "Assinatura compartilhada",
          amount: 25,
          dueDate: "2026-11-10",
          purchaseDate: "2026-11-10",
          recordId: "assinatura-nov",
          recurringRuleId: null,
          kind: "income",
          personId: "person-1",
          categoryId: "category-assinaturas",
          categoryName: "Assinaturas",
        },
        {
          id: "outra-receita-nov",
          name: "Outra receita",
          amount: 25,
          dueDate: "2026-11-10",
          purchaseDate: "2026-11-10",
          recordId: "outra-receita-nov",
          recurringRuleId: null,
          kind: "income",
          personId: "person-1",
        },
      ],
      owners: [{ id: "person-1", name: "João" }],
      debits: debits as never,
      cardExpenses: [],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const pending = (await service.status("user-1")).pending[0]!;
    await service.confirm(pending.id, ["assinatura-nov"], "user-1");
    // The sender document is never stored; only a hashed sender marker is.
    assert.ok(!JSON.stringify(matches).includes("00000000000"));

    debits.push(
      {
        externalId: "receipt-second",
        description: "PIX RECEBIDO 98765",
        amount: 26.5,
        date: "2026-12-11",
        direction: "credit",
        sourceBank: "Banco Alfa",
        payer: { name: "Marina Exemplo", documentNumber: "00000000000" },
        accountOwner: "João",
      },
      {
        externalId: "receipt-other-sender",
        description: "PIX RECEBIDO 4567",
        amount: 25,
        date: "2026-12-11",
        direction: "credit",
        sourceBank: "Banco Alfa",
        payer: { name: "Outra Pessoa", documentNumber: "11111111111" },
        accountOwner: "João",
      },
    );
    const result = await service.sync("user-1");
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 1);
    assert.ok(settled.some((id) => id.startsWith("named:")));
    const created = settledCandidates.find((candidate) =>
      String(candidate.id).startsWith("named:"),
    );
    assert.equal(created?.name, "Assinatura compartilhada");
    assert.equal(created?.categoryId, "category-assinaturas");
    assert.equal(created?.personId, "person-1");
    const status = await service.status("user-1");
    assert.deepEqual(
      status.pending.map((match) => match.description),
      ["PIX RECEBIDO 4567"],
    );
  });

  it("none of these launches an expense named after the statement, idempotently", async () => {
    const { service, settled, settledCandidates, settledSources, matches, rules } = setup({
      candidates: [],
      owners: [{ id: "person-maria", name: "Maria" }],
      debits: [
        {
          externalId: "tx-none-expense",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 123456",
          amount: 87.5,
          date: "2026-12-21",
          sourceBank: "Banco Alfa",
          accountOwner: "Maria",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const pending = (await service.status("user-1")).pending[0]!;
    const resolved = await service.ignore(pending.id, "user-1");
    assert.equal(resolved.pending.length, 0);
    assert.equal(resolved.recent[0]?.matchedName, "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 123456");
    assert.equal(settledCandidates.length, 1);
    assert.equal(settledCandidates[0]?.name, "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 123456");
    assert.equal(settledCandidates[0]?.kind, "expense");
    assert.equal(settledCandidates[0]?.customName, true);
    assert.equal(
      settledCandidates[0]?.statementDescription,
      "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 123456",
    );
    assert.equal(settledCandidates[0]?.personId, "person-maria");
    assert.equal(settledCandidates[0]?.personName, "Maria");
    assert.equal(settledSources[0]?.sourceBank, "Banco Alfa");
    assert.equal(matches[0]?.status, "confirmed");
    assert.deepEqual(matches[0]?.candidates, [{ statementEntry: true }]);
    // Nothing is learned: the next occurrence waits for confirmation again.
    assert.deepEqual(rules, []);
    // Retry and re-read never create the entry twice.
    await service.ignore(pending.id, "user-1");
    const again = await service.sync("user-1");
    assert.equal(again.pending, 0);
    assert.equal(settled.length, 1);
    assert.equal((await service.status("user-1")).pending.length, 0);
  });

  it("none of these launches equal pending incomes, without crossing person", async () => {
    const { service, settledCandidates, settledAmounts } = setup({
      candidates: [],
      owners: [
        { id: "person-maria", name: "Maria" },
        { id: "person-joao", name: "João" },
      ],
      debits: [
        {
          externalId: "tx-none-income-1",
          description: "PIX RECEBIDO LOJA EXEMPLO - DOCTO: 111111",
          amount: 100,
          date: "2026-12-10",
          direction: "credit",
          sourceBank: "Banco Alfa",
          accountOwner: "Maria",
        },
        {
          externalId: "tx-none-income-2",
          description: "PIX RECEBIDO LOJA EXEMPLO - DOCTO: 222222",
          amount: 120,
          date: "2026-12-17",
          direction: "credit",
          sourceBank: "Banco Alfa",
          accountOwner: "Maria",
        },
        {
          externalId: "tx-none-income-3",
          description: "PIX RECEBIDO LOJA EXEMPLO - DOCTO: 333333",
          amount: 130,
          date: "2026-12-18",
          direction: "credit",
          sourceBank: "Banco Beta",
          accountOwner: "João",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 3);
    const first = status.pending.find((match) => match.description.includes("111111"))!;
    const resolved = await service.ignore(first.id, "user-1");
    // Maria's equal pending launched too; João's same wording stays pending.
    assert.equal(resolved.pending.length, 1);
    assert.ok(resolved.pending[0]?.description.includes("333333"));
    assert.equal(settledCandidates.length, 2);
    assert.ok(settledCandidates.every((candidate) => candidate.kind === "income"));
    assert.deepEqual(
      settledCandidates.map((candidate) => candidate.name),
      ["PIX RECEBIDO LOJA EXEMPLO - DOCTO: 111111", "PIX RECEBIDO LOJA EXEMPLO - DOCTO: 222222"],
    );
    assert.deepEqual(
      settledAmounts.map((entry) => [entry.amount, entry.date]),
      [
        [100, "2026-12-10"],
        [120, "2026-12-17"],
      ],
    );
  });

  it("none of these stays neutral for own transfers and card bill payments", async () => {
    const own = setup({
      candidates: [],
      ownTransfersVisibility: "show",
      ownerNames: ["João"],
      debits: [
        {
          externalId: "tx-none-own",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
        },
      ],
    });
    await own.service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const ownPending = (await own.service.status("user-1")).pending[0]!;
    assert.equal(ownPending.ownTransfer, true);
    await own.service.ignore(ownPending.id, "user-1");
    assert.deepEqual(own.settled, []);
    assert.equal(own.matches[0]?.status, "ignored");
    assert.equal(own.matches[0]?.matchedName, "Transferência entre contas próprias");

    const bill = setup({
      candidates: [],
      debits: [
        {
          externalId: "tx-none-bill",
          description: "Pagamento de fatura",
          amount: 400,
          date: "2026-12-15",
        },
      ],
    });
    await bill.service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const billPending = (await bill.service.status("user-1")).pending[0]!;
    assert.equal(billPending.cardBillPayment, true);
    await bill.service.ignore(billPending.id, "user-1");
    assert.deepEqual(bill.settled, []);
    assert.equal(bill.matches[0]?.status, "ignored");
    assert.equal(bill.matches[0]?.matchedName, "Pagamento de fatura do cartão");
  });

  it("none of these on a payroll credit launches isolated, without propagation", async () => {
    const payroll = (id: string, amount: string, date: string) => ({
      id,
      userId: "user-1",
      externalId: `${id}-tx`,
      description: "TED C SAL P/ C CORRENTE",
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "credit",
      sourceBank: "Banco Alfa",
      personId: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settledCandidates, rules } = setup({
      candidates: [],
      debits: [],
      seedMatches: [
        payroll("payroll-1", "1000.00", "2026-12-15"),
        payroll("payroll-2", "2000.00", "2026-12-20"),
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 2);
    const first = status.pending.find((match) => match.amount === 1000)!;
    const resolved = await service.ignore(first.id, "user-1");
    assert.equal(resolved.pending.length, 1);
    assert.equal(resolved.pending[0]?.amount, 2000);
    assert.equal(settledCandidates.length, 1);
    assert.equal(settledCandidates[0]?.kind, "income");
    assert.equal(settledCandidates[0]?.name, "TED C SAL P/ C CORRENTE");
    assert.deepEqual(rules, []);
  });

  it("one-off launches only itself in the named group, without learning or propagation", async () => {
    const { service, settledCandidates, rules } = setup({
      candidates: [],
      debits: [
        {
          externalId: "tx-trip-1",
          description: "COMPRA HOTEL EXEMPLO",
          amount: 300,
          date: "2026-12-10",
          sourceBank: "Banco Alfa",
        },
        {
          externalId: "tx-trip-2",
          description: "COMPRA HOTEL EXEMPLO",
          amount: 320,
          date: "2026-12-12",
          sourceBank: "Banco Alfa",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 2);
    const first = status.pending.find((match) => match.amount === 300)!;
    const resolved = await service.confirmOneOff(first.id, "Viagem", "user-1");
    // The equal pending stays pending: one-off never propagates.
    assert.equal(resolved.pending.length, 1);
    assert.equal(resolved.pending[0]?.amount, 320);
    assert.equal(settledCandidates.length, 1);
    assert.equal(settledCandidates[0]?.name, "COMPRA HOTEL EXEMPLO");
    assert.equal(settledCandidates[0]?.oneOffGroupName, "Viagem");
    assert.deepEqual(rules, []);
    // Without a group name it is still a single one-off entry.
    const second = resolved.pending[0]!;
    const done = await service.confirmOneOff(second.id, undefined, "user-1");
    assert.equal(done.pending.length, 0);
    assert.equal(settledCandidates.length, 2);
    assert.equal(settledCandidates[1]?.oneOffGroupName, null);
    assert.deepEqual(rules, []);
  });

  it("old none-of-these rows become statement entries, automatic ignores do not", async () => {
    const legacy = (
      id: string,
      description: string,
      amount: string,
      date: string,
      direction: string,
      matchedName: string,
    ) => ({
      id,
      userId: "user-1",
      externalId: `${id}-tx`,
      description,
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "ignored",
      direction,
      sourceBank: "Banco Alfa",
      personId: "person-maria",
      candidates: [],
      matchedName,
    });
    const { service, settledCandidates, matches } = setup({
      candidates: [],
      debits: [],
      ownerNames: ["João"],
      owners: [{ id: "person-maria", name: "Maria" }],
      seedMatches: [
        legacy(
          "legacy-expense",
          "COMPRA LOJA EXEMPLO",
          "45.00",
          "2026-11-10",
          "debit",
          "Ignorado pelo usuário",
        ),
        legacy(
          "legacy-income",
          "PIX RECEBIDO LOJA EXEMPLO",
          "90.00",
          "2026-11-12",
          "credit",
          "Ignorado pelo usuário",
        ),
        legacy(
          "legacy-own",
          "Transferência enviada pelo Pix João Silva",
          "200.00",
          "2026-11-13",
          "debit",
          "Ignorado pelo usuário",
        ),
        legacy(
          "legacy-bill",
          "Pagamento de fatura",
          "400.00",
          "2026-11-14",
          "debit",
          "Ignorado pelo usuário",
        ),
        legacy(
          "auto-own",
          "Transferência enviada pelo Pix João Silva",
          "210.00",
          "2026-11-15",
          "debit",
          "Transferência entre contas próprias",
        ),
        legacy(
          "auto-bill",
          "Pagamento de fatura",
          "410.00",
          "2026-11-16",
          "credit",
          "Pagamento de fatura do cartão",
        ),
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.equal(settledCandidates.length, 2);
    assert.deepEqual(
      settledCandidates.map((candidate) => [candidate.name, candidate.kind, candidate.personId]),
      [
        ["COMPRA LOJA EXEMPLO", "expense", "person-maria"],
        ["PIX RECEBIDO LOJA EXEMPLO", "income", "person-maria"],
      ],
    );
    assert.ok(status.recent.some((match) => match.matchedName === "COMPRA LOJA EXEMPLO"));
    for (const id of ["legacy-own", "legacy-bill", "auto-own", "auto-bill"]) {
      assert.equal(matches.find((match) => match.id === id)?.status, "ignored", id);
    }
    // Opening again never duplicates the converted entries.
    await service.status("user-1");
    assert.equal(settledCandidates.length, 2);
  });

  it("converts every old none-of-these row in one opening, past fifty", async () => {
    const legacy = (
      id: string,
      description: string,
      amount: string,
      direction: string,
      personId: string,
    ) => ({
      id,
      userId: "user-1",
      externalId: `${id}-tx`,
      description,
      amount,
      date: new Date("2026-11-10T12:00:00.000Z"),
      status: "ignored",
      direction,
      sourceBank: "Banco Alfa",
      personId,
      candidates: [],
      matchedName: "Ignorado pelo usuário",
    });
    const eligible = Array.from({ length: 75 }, (_, index) =>
      legacy(
        `legacy-${index + 1}`,
        `COMPRA LOJA EXEMPLO ${index + 1}`,
        `${10 + index}.00`,
        index % 3 === 0 ? "credit" : "debit",
        index % 2 === 0 ? "person-joao" : "person-maria",
      ),
    );
    const { service, settledCandidates, matches } = setup({
      candidates: [],
      debits: [],
      ownerNames: ["João", "Maria"],
      owners: [
        { id: "person-joao", name: "João" },
        { id: "person-maria", name: "Maria" },
      ],
      seedMatches: [
        ...eligible,
        legacy(
          "legacy-own",
          "Transferência enviada pelo Pix João Silva",
          "200.00",
          "debit",
          "person-joao",
        ),
        legacy("legacy-bill", "Pagamento de fatura", "400.00", "debit", "person-maria"),
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    await service.status("user-1");
    // All 75 eligible rows converted in the single opening; the two neutral
    // exceptions stayed ignored and created nothing.
    assert.equal(settledCandidates.length, 75);
    assert.equal(
      settledCandidates.filter((candidate) => candidate.personId === "person-joao").length,
      38,
    );
    assert.equal(
      settledCandidates.filter((candidate) => candidate.personId === "person-maria").length,
      37,
    );
    for (const id of ["legacy-own", "legacy-bill"]) {
      assert.equal(matches.find((match) => match.id === id)?.status, "ignored", id);
    }
    assert.equal(matches.filter((match) => match.status === "confirmed").length, 75);
    // A second opening converts nothing again.
    await service.status("user-1");
    assert.equal(settledCandidates.length, 75);
  });
});

describe("bank sync manual month", () => {
  it("re-reads the marked month and reprocesses ignored/pending rows", async () => {
    const { service, settled, matches } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    // them again (auto/confirmed are never reprocessed), and must report month.
    const november = await service.sync("user-1", "2026-11");
    assert.equal(november.month, "2026-11");
    assert.equal(november.settled, 0);
    assert.equal(settled.length, 1);
    // stays pending (still ambiguous), without duplicating the match row.
    const before = matches.length;
    const december = await service.sync("user-1", "2026-12");
    assert.equal(december.month, "2026-12");
    assert.equal(december.pending, 2);
    assert.equal(matches.length, before);
    await assert.rejects(() => service.sync("user-1", "2027-01"), /mês atual/);
  });
});

const salarySchedule = {
  id: "sched-salary",
  userId: "user-1",
  name: "Salário mensal",
  kind: "salary",
  ruleType: "fixed_days",
  days: [5, 20],
  months: [],
  expectedAmount: "3000.00",
  personId: null,
};

describe("bank sync income schedules (dias de pagamento)", () => {
  it("salary credit on day 5 links to the expected payday and creates the income", async () => {
    const { service, settledAmounts } = setup({
      schedules: [salarySchedule],
      debits: [
        {
          externalId: "sal-1",
          description: "CREDITO SALARIO BANCO",
          amount: 3100.55,
          date: "2026-12-05",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.deepEqual(settledAmounts, [
      { id: "income-schedule:sched-salary:2026-12-05", amount: 3100.55, date: "2026-12-05" },
    ]);
    const status = await service.status("user-1");
    assert.equal(status.incomeSchedules[0]?.nextExpectedDate, "2027-01-05");
    assert.equal(status.recent[0]?.matchedName, "Salário mensal · 2026-12-05");
    assert.equal(status.recent[0]?.direction, "credit");
  });

  it("salary and salary advance with discounts settle their own expected payday", async () => {
    const schedules = [
      { ...salarySchedule, name: "Salário", days: [5], expectedAmount: "3000.00" },
      {
        ...salarySchedule,
        id: "sched-advance",
        name: "Adiantamento",
        days: [20],
        expectedAmount: "1200.00",
      },
    ];
    const advance = setup({
      schedules,
      candidates: [],
      debits: [
        {
          externalId: "advance-1",
          description: "CREDITO ADIANTAMENTO SALARIAL 98765",
          amount: 1080,
          date: "2026-12-19",
          direction: "credit",
        },
      ],
      cardExpenses: [],
    });
    const advanceResult = await advance.service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(advanceResult.settled, 1);
    assert.deepEqual(advance.settledAmounts, [
      { id: "income-schedule:sched-advance:2026-12-20", amount: 1080, date: "2026-12-19" },
    ]);

    const salary = setup({
      schedules,
      candidates: [
        {
          id: "salario-dez",
          name: "Salário",
          amount: 3000,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
          recordId: "salario-dez",
          recurringRuleId: null,
          kind: "income",
        },
        {
          id: "adiantamento-dez",
          name: "Adiantamento",
          amount: 1200,
          dueDate: "2026-12-20",
          purchaseDate: "2026-12-20",
          recordId: "adiantamento-dez",
          recurringRuleId: null,
          kind: "income",
        },
      ],
      debits: [
        {
          externalId: "salary-discount",
          description: "CREDITO SALARIO EMPRESA EXEMPLO 12345",
          amount: 2550,
          date: "2026-12-04",
          direction: "credit",
        },
      ],
      cardExpenses: [],
    });
    const salaryResult = await salary.service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(salaryResult.settled, 1);
    assert.deepEqual(salary.settled, ["salario-dez"]);
  });

  it("generic payroll between salary and advance paydays asks instead of guessing", async () => {
    const { service, settled } = setup({
      schedules: [
        { ...salarySchedule, name: "Salário", days: [5], expectedAmount: "3000.00" },
        {
          ...salarySchedule,
          id: "sched-advance",
          name: "Adiantamento",
          days: [19],
          expectedAmount: "2400.00",
        },
      ],
      candidates: [],
      seedMatches: [
        {
          id: "payroll-ambiguous",
          userId: "user-1",
          externalId: "payroll-ambiguous",
          description: "TED C SAL P/ C CORRENTE",
          amount: "2100.00",
          date: new Date("2026-06-12T12:00:00.000Z"),
          status: "pending",
          direction: "credit",
          sourceBank: "Banco Fictício",
          personId: null,
          candidates: [],
          matchedName: null,
        },
      ],
      debits: [],
      cardExpenses: [],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const result = await service.status("user-1");
    assert.equal(result.pending.length, 1);
    assert.deepEqual(settled, []);
  });

  it("vacation credit bigger than usual asks to split across the next two paydays", async () => {
    const { service, settledAmounts } = setup({
      schedules: [salarySchedule],
      debits: [
        {
          externalId: "ferias-1",
          description: "ADIANTAMENTO FERIAS",
          amount: 6200,
          date: "2027-01-02",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 1);
    const status = await service.status("user-1");
    assert.deepEqual(
      status.pending[0]?.candidates.map((candidate) => candidate.dueDate),
      ["2027-01-05", "2027-01-20"],
    );
    const confirmed = await service.confirm(
      status.pending[0]!.id,
      status.pending[0]!.candidates.map((candidate) => candidate.id),
      "user-1",
    );
    assert.equal(confirmed.pending.length, 0);
    // Expected 3000 on the first payday, remainder on the second.
    assert.deepEqual(
      settledAmounts.map((entry) => entry.amount),
      [3000, 3200],
    );
  });

  it("13º credit links the thirteenth parcel, not the salary payday", async () => {
    const { service, settledAmounts } = setup({
      schedules: [
        salarySchedule,
        {
          ...salarySchedule,
          id: "sched-13",
          name: "13º salário",
          kind: "thirteenth",
          days: [20],
          months: [11, 12],
          expectedAmount: "1500.00",
        },
      ],
      debits: [
        {
          externalId: "decimo-1",
          description: "CREDITO 13 SALARIO",
          amount: 1480,
          date: "2026-12-20",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(settledAmounts[0]?.id, "income-schedule:sched-13:2026-12-20");
  });

  it("abbreviated payroll credit in December links the 13º parcel by itself", async () => {
    const { service, settledAmounts, rules } = setup({
      schedules: [
        salarySchedule,
        {
          ...salarySchedule,
          id: "sched-13",
          name: "13º João",
          kind: "thirteenth",
          days: [20],
          months: [11, 12],
          expectedAmount: "1500.00",
        },
      ],
      debits: [
        {
          externalId: "ted-sal-1",
          description: "TED C SAL P/ C CORRENTE",
          amount: 1480,
          date: "2026-12-15",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.equal(settledAmounts[0]?.id, "income-schedule:sched-13:2026-12-20");
    // The 13º teaches nothing: no learned rule may settle later salary.
    assert.deepEqual(rules, []);
  });

  it("abbreviated payroll credit creates the 13º income with no 13º schedule", async () => {
    const { service, settledAmounts } = setup({
      schedules: [salarySchedule],
      debits: [
        {
          externalId: "ted-sal-2",
          description: "TED C SAL P/ C CORRENTE",
          amount: 1480,
          date: "2026-12-15",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.equal(settledAmounts[0]?.id, "income-schedule:thirteenth-inferred:2026-12-15");
    const status = await service.status("user-1");
    assert.equal(status.recent[0]?.matchedName, "13º salário · 2026-12-15");
  });

  it("pending December payroll credit re-links on the next reading, no manual month", async () => {
    const { service, settledAmounts } = setup({
      schedules: [salarySchedule],
      seedMatches: [
        {
          id: "match-pending",
          userId: "user-1",
          externalId: "ted-sal-3",
          description: "TED C SAL P/ C CORRENTE",
          amount: "1480.00",
          date: new Date("2026-12-15T12:00:00.000Z"),
          status: "pending",
          direction: "credit",
          sourceBank: null,
          candidates: [],
          matchedName: null,
        } as never,
      ],
      debits: [
        {
          externalId: "ted-sal-3",
          description: "TED C SAL P/ C CORRENTE",
          amount: 1480,
          date: "2026-12-15",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.equal(settledAmounts.length, 1);
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 0);
  });

  it("confirming the 13º resolves only it: no propagation, no learned rule", async () => {
    const pendingPayroll = (id: string, amount: string, date: string): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description: "TED C SAL P/ C CORRENTE - DOCTO: 000001",
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "credit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled, rules } = setup({
      schedules: [salarySchedule],
      candidates: [],
      seedMatches: [
        pendingPayroll("pay-dec-15", "1500.00", "2026-12-15"),
        pendingPayroll("pay-nov-23", "3100.00", "2026-11-23"),
        pendingPayroll("pay-dec-03", "3050.00", "2026-12-03"),
      ],
    });
    const result = await service.confirm(
      "pay-dec-15",
      ["income-schedule:thirteenth-inferred:2026-12-15"],
      "user-1",
    );
    // Only the confirmed 13º settled; equal pending payroll credits (the
    // salary payments around it) stay waiting for their own decision.
    assert.deepEqual(settled, ["income-schedule:thirteenth-inferred:2026-12-15"]);
    assert.deepEqual(result.pending.map((match) => match.id).sort(), ["pay-dec-03", "pay-nov-23"]);
    assert.deepEqual(rules, []);
  });

  it("naming a payroll credit as 13º resolves only it and teaches nothing", async () => {
    const pendingPayroll = (id: string, amount: string, date: string): BankSyncMatchRecord => ({
      id,
      userId: "user-1",
      externalId: id,
      description: "TED C SAL P/ C CORRENTE - DOCTO: 000002",
      amount,
      date: new Date(`${date}T12:00:00.000Z`),
      status: "pending",
      direction: "credit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    const { service, settled, rules, matches } = setup({
      seedMatches: [
        pendingPayroll("pay-13", "1500.00", "2026-12-15"),
        pendingPayroll("pay-salary", "3100.00", "2026-12-20"),
      ],
    });
    const result = await service.confirmNamed("pay-13", "13º salário", "user-1");
    assert.equal(settled.filter((id) => id.startsWith("named:")).length, 1);
    assert.deepEqual(
      result.pending.map((match) => match.id),
      ["pay-salary"],
    );
    assert.deepEqual(rules, []);
    // No named-new marker: the next payroll credit must not auto-create
    // another 13º under that name.
    assert.deepEqual(matches.find((match) => match.id === "pay-13")?.candidates, []);
  });

  it("a legacy learned rule pointing at the 13º never settles the salary", async () => {
    const { service, settledAmounts, rules } = setup({
      schedules: [salarySchedule],
      seedRules: [{ descriptionKey: "ted sal corrente", targetName: "13º salário" }],
      debits: [
        {
          externalId: "sal-after-13",
          description: "TED C SAL P/ C CORRENTE",
          amount: 3100,
          date: "2026-12-20",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.deepEqual(settledAmounts, [
      { id: "income-schedule:sched-salary:2026-12-20", amount: 3100, date: "2026-12-20" },
    ]);
    assert.deepEqual(rules, []);
  });

  it("random pix recebido does not auto-settle an expected payday", async () => {
    const { service } = setup({
      schedules: [salarySchedule],
      debits: [
        {
          externalId: "pix-1",
          description: "PIX RECEBIDO FULANO",
          amount: 3000,
          date: "2026-12-05",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 1);
  });

  it("saves a fifth-business-day schedule and reports the next expected date", async () => {
    const { service } = setup({ debits: [] });
    const status = await service.saveIncomeSchedule(
      {
        name: "Salário mensal B",
        kind: "salary",
        ruleType: "business_day",
        days: [5],
        months: [],
        expectedAmount: 3200,
        personId: null,
      },
      "user-1",
    );
    assert.equal(status.incomeSchedules.length, 1);
    assert.equal(status.incomeSchedules[0]?.nextExpectedDate, "2027-01-07");
    const removed = await service.deleteIncomeSchedule(status.incomeSchedules[0]!.id, "user-1");
    assert.equal(removed.incomeSchedules.length, 0);
  });

  it("statement entry shows how the expense came in the bank statement", async () => {
    const { service } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const found = await service.statementEntry("user-1", {
      name: "Energia",
      amount: 150,
      date: "2026-12-20",
    });
    assert.equal(found.entry?.description, "PAGAMENTO ENERGIA ELETRICA");
    assert.equal(found.entry?.status, "auto");
    const missing = await service.statementEntry("user-1", {
      name: "Energia",
      amount: 150,
      date: "2026-11-20",
    });
    assert.equal(missing.entry, null);
  });
});

describe("bank sync own-account transfers", () => {
  it("with hide chosen, own transfer settles nothing, waits for nothing and unlearns the generic rule", async () => {
    const { service, settled, rules, matches } = setup({
      ownTransfersVisibility: "hide",
      ownerNames: ["João", "Maria"],
      seedRules: [
        {
          descriptionKey: "transferencia enviada pelo pix joao silva",
          targetName: "Telefonia",
        },
      ],
      debits: [
        {
          externalId: "own-out",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
        },
        {
          externalId: "own-in",
          description: "Transferência recebida pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 0);
    assert.deepEqual(settled, []);
    assert.deepEqual(rules, []);
    assert.deepEqual(
      matches.map((match) => match.status),
      ["ignored", "ignored"],
    );
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 0);
  });

  it("with hide chosen, legacy own-transfer pending is cleared on status, without a new reading", async () => {
    const { service, matches } = setup({
      ownTransfersVisibility: "hide",
      ownerNames: ["João", "Maria"],
      debits: [],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    matches.push(
      {
        id: "legacy-own-out",
        userId: "user-1",
        externalId: "legacy-own-out-tx",
        description: "Transferência Pix enviada - João Silva",
        amount: "200.00",
        date: new Date("2026-12-20T12:00:00.000Z"),
        status: "pending",
        direction: "debit",
        sourceBank: "Banco Alfa",
        candidates: [],
        matchedName: null,
      },
      {
        id: "legacy-other",
        userId: "user-1",
        externalId: "legacy-other-tx",
        description: "Transferência Pix enviada - Ana Souza",
        amount: "200.00",
        date: new Date("2026-12-20T12:00:00.000Z"),
        status: "pending",
        direction: "debit",
        sourceBank: "Banco Alfa",
        candidates: [],
        matchedName: null,
      },
    );
    const status = await service.status("user-1");
    assert.deepEqual(
      status.pending.map((match) => match.id),
      ["legacy-other"],
    );
    assert.equal(matches.find((match) => match.id === "legacy-own-out")?.status, "ignored");
  });

  it("with hide chosen, own credit does not settle an expected payday", async () => {
    const { service, settledAmounts } = setup({
      ownTransfersVisibility: "hide",
      ownerNames: ["João"],
      schedules: [salarySchedule],
      debits: [
        {
          externalId: "own-credit",
          description: "Transferência recebida pelo Pix João Silva",
          amount: 3000,
          date: "2026-12-05",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 0);
    assert.deepEqual(settledAmounts, []);
  });

  it("with hide chosen, payer equal to receiver is neutral even when the description is generic", async () => {
    const { service, settled, rules } = setup({
      ownTransfersVisibility: "hide",
      debits: [
        {
          externalId: "ted-own",
          description: "TED ENVIADA",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
          payer: { name: "João Silva", documentNumber: "***.123.456-**" },
          receiver: { name: "João Silva", documentNumber: "***.123.456-**" },
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 0);
    assert.deepEqual(settled, []);
    assert.deepEqual(rules, []);
  });

  it("manually confirming a legacy own pending settles but does not learn the generic link", async () => {
    const { service, settled, rules, matches } = setup({ ownerNames: ["João"], debits: [] });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    matches.push({
      id: "legacy-own",
      userId: "user-1",
      externalId: "legacy-own-tx",
      description: "Transferência enviada pelo Pix João Silva",
      amount: "900.00",
      date: new Date("2026-12-20T12:00:00.000Z"),
      status: "pending",
      direction: "debit",
      sourceBank: null,
      candidates: [],
      matchedName: null,
    });
    await service.confirm("legacy-own", ["b"], "user-1");
    assert.deepEqual(settled, ["b"]);
    assert.deepEqual(rules, []);
  });
  it("without a saved choice, the first own transfer asks instead of vanishing", async () => {
    const { service, settled, rules, matches } = setup({
      ownerNames: ["João", "Maria"],
      seedRules: [
        {
          descriptionKey: "transferencia enviada pelo pix joao silva",
          targetName: "Telefonia",
        },
      ],
      debits: [
        {
          externalId: "own-out",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
        },
        {
          externalId: "own-in",
          description: "Transferência recebida pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "credit",
        },
        {
          externalId: "loja",
          description: "PIX ENVIADO LOJA EXEMPLO",
          amount: 500,
          date: "2026-12-20",
          direction: "debit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.deepEqual(settled, []);
    assert.deepEqual(rules, []);
    // Nothing was silently neutralized: both legs wait on the choice.
    assert.deepEqual(
      matches.filter((match) => match.externalId.startsWith("own-")).map((match) => match.status),
      ["pending", "pending"],
    );
    const status = await service.status("user-1");
    assert.equal(status.ownTransfersVisibility, null);
    assert.equal(status.ownTransfersPendingCount, 2);
    // Kept out of the confirmation list until the user picks show or hide;
    // the ordinary pending movement is unaffected.
    assert.deepEqual(
      status.pending.map((match) => match.description),
      ["PIX ENVIADO LOJA EXEMPLO"],
    );
  });

  it("without a saved choice, legacy pendings and recently neutralized rows ask, untouched", async () => {
    const { service, matches } = setup({ ownerNames: ["João", "Maria"], debits: [] });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const base = {
      userId: "user-1",
      description: "Transferência Pix enviada - João Silva",
      amount: "200.00",
      direction: "debit",
      sourceBank: "Banco Alfa",
      candidates: [],
    };
    matches.push(
      {
        ...base,
        id: "legacy-own-pending",
        externalId: "legacy-own-pending-tx",
        date: new Date("2026-12-20T12:00:00.000Z"),
        status: "pending",
        matchedName: null,
      },
      {
        ...base,
        id: "neutralized-recent",
        externalId: "neutralized-recent-tx",
        date: new Date("2026-12-19T12:00:00.000Z"),
        status: "ignored",
        matchedName: "Transferência entre contas próprias",
      },
      {
        ...base,
        id: "neutralized-old",
        externalId: "neutralized-old-tx",
        date: new Date("2026-09-01T12:00:00.000Z"),
        status: "ignored",
        matchedName: "Transferência entre contas próprias",
      },
      {
        ...base,
        id: "user-ignored",
        externalId: "user-ignored-tx",
        date: new Date("2026-12-19T12:00:00.000Z"),
        status: "ignored",
        matchedName: "Ignorado pelo usuário",
      },
    );
    const status = await service.status("user-1");
    assert.equal(status.ownTransfersVisibility, null);
    // Pending + recently neutralized ask; old and user-ignored do not.
    assert.equal(status.ownTransfersPendingCount, 2);
    assert.deepEqual(status.pending, []);
    assert.equal(matches.find((match) => match.id === "legacy-own-pending")?.status, "pending");
  });

  it("choosing hide at the prompt clears the waiting transfers at once", async () => {
    const { service, matches } = setup({
      ownerNames: ["João"],
      debits: [
        {
          externalId: "own-out",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal((await service.status("user-1")).ownTransfersPendingCount, 1);
    const status = await service.setOwnTransfersVisibility("hide", "user-1");
    assert.equal(status.ownTransfersVisibility, "hide");
    assert.equal(status.ownTransfersPendingCount, 0);
    assert.deepEqual(status.pending, []);
    assert.equal(matches[0]?.status, "ignored");
    // Later readings keep hiding without asking again.
    const again = await service.sync("user-1");
    assert.equal(again.pending, 0);
    assert.equal(matches[0]?.status, "ignored");
  });

  it("choosing show at the prompt lists them as normal pendings, without learning", async () => {
    const { service, settled, rules, matches } = setup({
      ownerNames: ["João"],
      debits: [
        {
          externalId: "own-out",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    // An equal own transfer also waiting: confirming one must not resolve
    // the other through a learned link.
    matches.push({
      id: "own-out-2",
      userId: "user-1",
      externalId: "own-out-2-tx",
      description: "Transferência enviada pelo Pix João Silva",
      amount: "200.00",
      date: new Date("2026-12-21T12:00:00.000Z"),
      status: "pending",
      direction: "debit",
      sourceBank: "Banco Beta",
      candidates: [{ ownTransfer: true }],
      matchedName: null,
    });
    const status = await service.setOwnTransfersVisibility("show", "user-1");
    assert.equal(status.ownTransfersVisibility, "show");
    assert.equal(status.ownTransfersPendingCount, 0);
    assert.equal(status.pending.length, 2);
    assert.ok(status.pending.every((match) => match.ownTransfer));
    // The internal marker never leaks as a selectable candidate.
    assert.ok(
      status.pending.every((match) =>
        match.candidates.every((candidate) => typeof candidate.id === "string"),
      ),
    );
    const first = status.pending.find((match) => match.id !== "own-out-2");
    assert.ok(first);
    await service.confirm(first.id, ["b"], "user-1");
    assert.deepEqual(settled, ["b"]);
    assert.deepEqual(rules, []);
    assert.equal(matches.find((match) => match.id === "own-out-2")?.status, "pending");
  });

  it("choosing show brings back recently neutralized transfers, never user-ignored or old ones", async () => {
    const { service, matches } = setup({ ownerNames: ["João"], debits: [] });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const base = {
      userId: "user-1",
      description: "Transferência Pix enviada - João Silva",
      amount: "200.00",
      direction: "debit",
      sourceBank: "Banco Alfa",
      candidates: [],
      status: "ignored",
    };
    matches.push(
      {
        ...base,
        id: "neutralized-recent",
        externalId: "neutralized-recent-tx",
        date: new Date("2026-12-19T12:00:00.000Z"),
        matchedName: "Transferência entre contas próprias",
      },
      {
        ...base,
        id: "neutralized-old",
        externalId: "neutralized-old-tx",
        date: new Date("2026-09-01T12:00:00.000Z"),
        matchedName: "Transferência entre contas próprias",
      },
      {
        ...base,
        id: "user-ignored",
        externalId: "user-ignored-tx",
        date: new Date("2026-12-19T12:00:00.000Z"),
        matchedName: "Ignorado pelo usuário",
      },
    );
    const status = await service.setOwnTransfersVisibility("show", "user-1");
    assert.deepEqual(
      status.pending.map((match) => match.id),
      ["neutralized-recent"],
    );
    assert.equal(status.pending[0]?.ownTransfer, true);
    assert.equal(matches.find((match) => match.id === "neutralized-old")?.status, "ignored");
    assert.equal(matches.find((match) => match.id === "user-ignored")?.status, "ignored");
  });

  it("with show chosen, a learned rule never auto-settles an own transfer", async () => {
    const { service, settled, rules } = setup({
      ownTransfersVisibility: "show",
      ownerNames: ["João"],
      seedRules: [
        {
          descriptionKey: "transferencia enviada pelo pix joao silva",
          targetName: "Condominio",
        },
      ],
      debits: [
        {
          externalId: "own-out",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 1);
    assert.deepEqual(settled, []);
    assert.deepEqual(rules, []);
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 1);
    assert.equal(status.pending[0]?.ownTransfer, true);
  });

  it("with show chosen, an own credit waits instead of settling an expected payday", async () => {
    const { service, settledAmounts } = setup({
      ownTransfersVisibility: "show",
      ownerNames: ["João"],
      schedules: [salarySchedule],
      debits: [
        {
          externalId: "own-credit",
          description: "Transferência recebida pelo Pix João Silva",
          amount: 3000,
          date: "2026-12-05",
          direction: "credit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 0);
    assert.equal(result.pending, 1);
    assert.deepEqual(settledAmounts, []);
  });

  it("toggling hide then show in settings applies immediately both ways", async () => {
    const { service, matches } = setup({
      ownTransfersVisibility: "hide",
      ownerNames: ["João"],
      debits: [
        {
          externalId: "own-out",
          description: "Transferência enviada pelo Pix João Silva",
          amount: 200,
          date: "2026-12-20",
          direction: "debit",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(matches[0]?.status, "ignored");
    const shown = await service.setOwnTransfersVisibility("show", "user-1");
    assert.equal(shown.pending.length, 1);
    assert.equal(shown.pending[0]?.ownTransfer, true);
    const hidden = await service.setOwnTransfersVisibility("hide", "user-1");
    assert.deepEqual(hidden.pending, []);
    assert.equal(matches[0]?.status, "ignored");
  });

  it("saving the choice without a bank connection fails", async () => {
    const { service } = setup({ debits: [] });
    await assert.rejects(service.setOwnTransfersVisibility("hide", "user-1"));
  });

  it("shows the origin bank and backfills it on an already pending movement", async () => {
    const { service, matches } = setup({
      seedMatches: [
        {
          id: "match-old",
          userId: "user-1",
          externalId: "tx-old",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 000001",
          amount: "45.00",
          date: new Date("2026-12-18T12:00:00.000Z"),
          status: "pending",
          direction: "debit",
          sourceBank: null,
          candidates: [],
          matchedName: null,
        },
      ],
      debits: [
        {
          externalId: "tx-old",
          description: "COMPRA CARTAO - LOJA EXEMPLO - DOCTO: 000001",
          amount: 45,
          date: "2026-12-18",
          sourceBank: "Banco B",
        },
        {
          externalId: "tx-new",
          description: "PIX ENVIADO LOJA",
          amount: 500,
          date: "2026-12-19",
          sourceBank: "Banco A",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    const byExternal = new Map(matches.map((match) => [match.externalId, match.sourceBank]));
    assert.equal(byExternal.get("tx-old"), "Banco B");
    assert.equal(byExternal.get("tx-new"), "Banco A");
    assert.deepEqual(status.pending.map((match) => match.sourceBank).sort(), [
      "Banco A",
      "Banco B",
    ]);
  });
});

describe("bank sync card bill payments and source backfill", () => {
  const cardCandidates = [
    {
      id: "card-dec",
      name: "Cartão principal",
      amount: 1,
      dueDate: "2026-12-20",
      purchaseDate: "2026-12-20",
      recordId: null,
      recurringRuleId: "card-rule",
      kind: "invoice" as const,
      alreadySettled: true,
      settledDate: "2026-12-15",
      settledAmount: 900,
    },
    {
      id: "card-jan",
      name: "Cartão principal",
      amount: 1,
      dueDate: "2027-01-20",
      purchaseDate: "2027-01-20",
      recordId: null,
      recurringRuleId: "card-rule",
      kind: "invoice" as const,
    },
  ];

  it("advance bill payment links the next cycle and its credit leg is neutral", async () => {
    const { service, settledAmounts, matches } = setup({
      candidates: cardCandidates,
      debits: [
        {
          externalId: "bill-advance",
          description: "Pagamento de fatura (Banco Alfa)",
          amount: 300,
          date: "2026-12-22",
          direction: "debit",
          sourceBank: "Banco Alfa",
        },
        {
          externalId: "bill-credit",
          description: "Pagamento de fatura",
          amount: 300,
          date: "2026-12-22",
          direction: "credit",
          sourceBank: "Banco Alfa",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.deepEqual(settledAmounts, [{ id: "card-jan", amount: 300, date: "2026-12-22" }]);
    assert.equal(matches.find((match) => match.externalId === "bill-credit")?.status, "ignored");
  });

  it("passes the origin bank to settlement so the entry links to that account", async () => {
    const { service, settledSources } = setup({
      debits: [
        {
          externalId: "tx-bank",
          description: "PAGAMENTO ENERGIA ELETRICA",
          amount: 150,
          date: "2026-12-20",
          sourceBank: "Banco Beta",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.deepEqual(settledSources, [{ id: "rule-1:2026-12-20", sourceBank: "Banco Beta" }]);
  });

  it("two partial payments in one reading accumulate on the same bill entry", async () => {
    const candidates = [
      {
        id: "card-dec",
        name: "Cartão principal",
        amount: 1,
        dueDate: "2026-12-20",
        purchaseDate: "2026-12-20",
        recordId: null,
        recurringRuleId: "card-rule",
        kind: "invoice" as const,
      },
      cardCandidates[1],
    ];
    const { service, settledAmounts } = setup({
      candidates,
      debits: [
        {
          externalId: "bill-part-1",
          description: "Pagamento de fatura",
          amount: 400,
          date: "2026-12-10",
          direction: "debit",
        },
        {
          externalId: "bill-part-2",
          description: "Pagamento de fatura",
          amount: 250,
          date: "2026-12-18",
          direction: "debit",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 2);
    assert.deepEqual(
      settledAmounts.map((entry) => [entry.id, entry.amount]),
      [
        ["card-dec", 400],
        ["card-dec", 250],
      ],
    );
    assert.equal(candidates[0].settledAmount, 650);
  });

  it("pending bill payment is re-decided on the next reading instead of waiting", async () => {
    const { service, settledAmounts, matches } = setup({
      candidates: cardCandidates,
      seedMatches: [
        {
          id: "match-bill",
          userId: "user-1",
          externalId: "bill-advance",
          description: "Pagamento de fatura (Banco Alfa)",
          amount: "300.00",
          date: new Date("2026-12-22T12:00:00.000Z"),
          status: "pending",
          direction: "debit",
          sourceBank: null,
          candidates: [],
          matchedName: null,
        },
      ],
      debits: [
        {
          externalId: "bill-advance",
          description: "Pagamento de fatura (Banco Alfa)",
          amount: 300,
          date: "2026-12-22",
          direction: "debit",
          sourceBank: "Banco Alfa",
        },
      ],
    });
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(result.settled, 1);
    assert.equal(result.pending, 0);
    assert.deepEqual(settledAmounts, [{ id: "card-jan", amount: 300, date: "2026-12-22" }]);
    assert.equal(matches[0]?.status, "auto");
    assert.equal(matches[0]?.sourceBank, "Banco Alfa");
  });

  it("opening status resolves a legacy pending bill payment without a new reading", async () => {
    const { service, settledAmounts, matches } = setup({
      candidates: [
        {
          id: "card-a",
          name: "Cartão Maria",
          amount: 1,
          dueDate: "2026-12-20",
          purchaseDate: "2026-12-20",
          recordId: null,
          recurringRuleId: "card-a-rule",
          kind: "invoice" as const,
          identityNames: ["Banco Alfa"],
        },
        {
          id: "card-b",
          name: "Cartão João",
          amount: 1,
          dueDate: "2026-12-20",
          purchaseDate: "2026-12-20",
          recordId: null,
          recurringRuleId: "card-b-rule",
          kind: "invoice" as const,
          identityNames: ["Banco Beta"],
        },
      ],
      seedMatches: [
        {
          id: "match-bill-legacy",
          userId: "user-1",
          externalId: "bill-legacy",
          description: "Pagamento de fatura (Banco Alfa)",
          amount: "300.00",
          date: new Date("2026-12-15T12:00:00.000Z"),
          status: "pending",
          direction: "debit",
          sourceBank: "Banco Alfa",
          candidates: [],
          matchedName: null,
        },
      ],
      // The movement no longer appears in the statement reading window.
      debits: [],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.equal(matches[0]?.status, "pending");
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 0);
    assert.equal(matches[0]?.status, "auto");
    assert.deepEqual(settledAmounts, [{ id: "card-a", amount: 300, date: "2026-12-15" }]);
  });

  it("bill payment cannot be registered as a new named expense", async () => {
    const { service, matches } = setup({ debits: [] });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    matches.push({
      id: "match-bill-named",
      userId: "user-1",
      externalId: "bill-named",
      description: "Pagamento de fatura",
      amount: "300.00",
      date: new Date("2026-12-22T12:00:00.000Z"),
      status: "pending",
      direction: "debit",
      sourceBank: "Banco Alfa",
      candidates: [],
      matchedName: null,
    });
    await assert.rejects(service.confirmNamed("match-bill-named", "Fatura nova", "user-1"), {
      code: "BANK_SYNC_CARD_BILL_PAYMENT",
    });
  });

  it("opening status backfills the origin bank on legacy pending rows", async () => {
    const { service, matches } = setup({
      debits: [
        {
          externalId: "tx-legacy",
          description: "PIX ENVIADO LOJA",
          amount: 500,
          date: "2026-11-10",
          sourceBank: "Banco Alfa",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    // Simulate a row created before source_bank existed.
    matches[0].sourceBank = null;
    const status = await service.status("user-1");
    assert.equal(status.pending[0]?.sourceBank, "Banco Alfa");
    assert.equal(matches[0]?.sourceBank, "Banco Alfa");
  });

  it("backfills pending rows that stored the aggregator name as origin", async () => {
    const { service, matches } = setup({
      seedMatches: [
        {
          id: "match-aggregator",
          userId: "user-1",
          externalId: "tx-aggregator",
          description: "PIX RECEBIDO EMPRESA EXEMPLO",
          amount: "1000.00",
          date: new Date("2026-12-15T12:00:00.000Z"),
          status: "pending",
          direction: "credit",
          sourceBank: "MeuPluggy",
          candidates: [],
          matchedName: null,
        },
      ],
      debits: [
        {
          externalId: "tx-aggregator",
          description: "PIX RECEBIDO EMPRESA EXEMPLO",
          amount: 1000,
          date: "2026-12-15",
          direction: "credit",
          sourceBank: "Banco Digital Exemplo",
        },
      ],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.equal(status.pending[0]?.sourceBank, "Banco Digital Exemplo");
    assert.equal(matches[0]?.sourceBank, "Banco Digital Exemplo");
  });

  it("never presents the aggregator as origin bank", async () => {
    const { service } = setup({
      seedMatches: [
        {
          id: "match-aggregator-only",
          userId: "user-1",
          externalId: "tx-unknown-origin",
          description: "PIX RECEBIDO",
          amount: "100.00",
          date: new Date("2026-12-15T12:00:00.000Z"),
          status: "pending",
          direction: "credit",
          sourceBank: "MeuPluggy",
          candidates: [],
          matchedName: null,
        },
      ],
      debits: [],
    });
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const status = await service.status("user-1");
    assert.equal(status.pending[0]?.sourceBank, null);
  });
});

describe("bank sync suggestions by person", () => {
  const owners = [
    { id: "person-a", name: "Ana Exemplo" },
    { id: "person-b", name: "Bruno Exemplo" },
  ];
  const candidates = [
    {
      id: "cand-a",
      name: "Internet",
      amount: 100,
      dueDate: "2026-12-10",
      purchaseDate: "2026-12-10",
      recordId: "rec-a",
      recurringRuleId: null,
      kind: "expense" as const,
      personId: "person-a",
      personName: "Ana Exemplo",
    },
    {
      id: "cand-b",
      name: "Internet",
      amount: 100,
      dueDate: "2026-12-10",
      purchaseDate: "2026-12-10",
      recordId: "rec-b",
      recurringRuleId: null,
      kind: "expense" as const,
      personId: "person-b",
      personName: "Bruno Exemplo",
    },
  ];

  it("suggests only the account holder's entries, in both directions", async () => {
    for (const [accountOwner, expected] of [
      ["ANA EXEMPLO", "cand-a"],
      ["BRUNO EXEMPLO", "cand-b"],
    ] as const) {
      const { service, matches } = setup({
        owners,
        candidates,
        debits: [
          {
            externalId: `tx-${expected}`,
            description: "PAGAMENTO INTERNET",
            amount: 100,
            date: "2026-12-10",
            accountOwner,
          },
        ],
      });
      await service.connect(
        { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
        "user-1",
      );
      const status = await service.status("user-1");
      const suggested = status.pending.flatMap((match) =>
        match.candidates.map((candidate) => candidate.id),
      );
      // Either auto-settled into the holder's entry or pending suggesting
      // only it — never the other person's.
      assert.ok(!suggested.includes(expected === "cand-a" ? "cand-b" : "cand-a"));
      assert.equal(matches[0]?.personId, expected === "cand-a" ? "person-a" : "person-b");
    }
  });

  it("manual search still offers both people, identified by name", async () => {
    const { service } = setup({
      owners,
      candidates,
      seedMatches: [
        {
          id: "match-manual",
          userId: "user-1",
          externalId: "tx-manual",
          description: "PAGAMENTO INTERNET",
          amount: "100.00",
          date: new Date("2026-12-10T12:00:00.000Z"),
          status: "pending",
          direction: "debit",
          sourceBank: "Banco Exemplo",
          personId: "person-a",
          candidates: [],
          matchedName: null,
        },
      ],
    });
    const { options } = await service.options("match-manual", "user-1");
    assert.deepEqual(options.map((option) => option.personName).sort(), [
      "Ana Exemplo",
      "Bruno Exemplo",
    ]);
  });

  it("propagation does not cross to the other person's equal pending", async () => {
    const { service, matches } = setup({
      owners,
      candidates,
      seedMatches: [
        {
          id: "match-a",
          userId: "user-1",
          externalId: "tx-a",
          description: "COMPRA MERCADO EXEMPLO",
          amount: "80.00",
          date: new Date("2026-12-10T12:00:00.000Z"),
          status: "pending",
          direction: "debit",
          sourceBank: "Banco Exemplo",
          personId: "person-a",
          candidates: [],
          matchedName: null,
        },
        {
          id: "match-b",
          userId: "user-1",
          externalId: "tx-b",
          description: "COMPRA MERCADO EXEMPLO",
          amount: "80.00",
          date: new Date("2026-12-11T12:00:00.000Z"),
          status: "pending",
          direction: "debit",
          sourceBank: "Banco Exemplo",
          personId: "person-b",
          candidates: [],
          matchedName: null,
        },
      ],
    });
    await service.confirmNamed("match-a", "Mercado", "user-1");
    assert.equal(matches.find((match) => match.id === "match-a")?.status, "confirmed");
    assert.equal(matches.find((match) => match.id === "match-b")?.status, "pending");
  });
});

describe("bank sync with one connection per login", () => {
  const owners = [
    { id: "person-joao", name: "João Silva", email: "joao@exemplo.com", role: "admin" },
    { id: "person-maria", name: "Maria Souza", email: "maria@exemplo.com", role: "member" },
  ];
  const logins = {
    "user-1": { name: "João Silva", email: "joao@exemplo.com" },
    "user-2": { name: "Maria Souza", email: "maria@exemplo.com" },
  };
  const joaoCredentials = {
    clientId: "client-joao",
    clientSecret: "secret-joao",
    itemIds: ["item-joao"],
  };
  const mariaCredentials = {
    clientId: "client-maria",
    clientSecret: "secret-maria",
    itemIds: ["item-maria"],
  };

  it("connecting the second login keeps the first and reads both, each movement with its person", async () => {
    const { service, matches, getConnection, getConnections, cardExpenseRows } = setup({
      owners,
      logins,
      debitsByItemId: {
        "item-joao": [
          {
            externalId: "tx-joao-1",
            description: "PAGAMENTO PADARIA EXEMPLO",
            amount: 40,
            date: "2026-12-20",
            sourceBank: "Banco Alfa",
          },
        ],
        "item-maria": [
          {
            externalId: "tx-maria-1",
            description: "PAGAMENTO FARMACIA EXEMPLO",
            amount: 60,
            date: "2026-12-20",
            sourceBank: "Banco Alfa",
          },
        ],
      },
      cardExpensesByItemId: {
        "item-joao": [
          {
            externalId: "card-joao-1",
            cardName: "Banco Alfa",
            description: "LIVRARIA EXEMPLO",
            amount: 100,
            date: "2026-12-15",
            status: "posted",
            installmentNumber: null,
            totalInstallments: null,
            billKey: "bill-joao",
            billDueDate: "2027-01-10",
          },
        ],
        "item-maria": [
          {
            externalId: "card-maria-1",
            cardName: "Banco Alfa",
            description: "PAPELARIA EXEMPLO",
            amount: 200,
            date: "2026-12-15",
            status: "posted",
            installmentNumber: null,
            totalInstallments: null,
            billKey: "bill-maria",
            billDueDate: "2027-01-10",
          },
        ],
      },
    });

    await service.connect(joaoCredentials, "user-1", "user-1");
    const joaoStored = getConnection("user-1");
    assert.ok(joaoStored);

    const result = await service.connect(mariaCredentials, "user-1", "user-2");
    assert.equal(result.failedConnections, 0);
    assert.equal(getConnections().length, 2);
    // The first login's credentials were not replaced by the second login's.
    assert.equal(getConnection("user-1")?.clientSecretEncrypted, joaoStored.clientSecretEncrypted);
    assert.notEqual(
      getConnection("user-2")?.clientSecretEncrypted,
      joaoStored.clientSecretEncrypted,
    );

    // Same bank, different people: each pending belongs to its own person.
    const joaoPending = matches.find((match) => match.externalId === "tx-joao-1");
    const mariaPending = matches.find((match) => match.externalId === "tx-maria-1");
    assert.equal(joaoPending?.personId, "person-joao");
    assert.equal(mariaPending?.personId, "person-maria");
    assert.equal(joaoPending?.sourceBank, "Banco Alfa");
    assert.equal(mariaPending?.sourceBank, "Banco Alfa");

    // Card purchases stay separated by person too.
    assert.equal(
      cardExpenseRows.find((row) => row.externalId === "card-joao-1")?.personId,
      "person-joao",
    );
    assert.equal(
      cardExpenseRows.find((row) => row.externalId === "card-maria-1")?.personId,
      "person-maria",
    );

    const statusForMaria = await service.status("user-1", "user-2");
    assert.equal(statusForMaria.connections.length, 2);
    assert.equal(statusForMaria.myConnection?.name, "Maria Souza");
    assert.equal(statusForMaria.myConnection?.mine, true);
    assert.equal(
      statusForMaria.connections.find((entry) => entry.name === "João Silva")?.mine,
      false,
    );
    // Credentials never come back to the screen.
    assert.ok(!JSON.stringify(statusForMaria).includes("secret-joao"));
    assert.ok(!JSON.stringify(statusForMaria).includes("secret-maria"));
  });

  it("a failing connection does not block the other and disconnecting removes only its own", async () => {
    const { service, matches, getConnections } = setup({
      owners,
      logins,
      failItemIds: ["item-maria"],
      debitsByItemId: {
        "item-joao": [
          {
            externalId: "tx-joao-2",
            description: "PAGAMENTO PADARIA EXEMPLO",
            amount: 40,
            date: "2026-12-20",
            sourceBank: "Banco Alfa",
          },
        ],
        "item-maria": [],
      },
    });

    await service.connect(joaoCredentials, "user-1", "user-1");
    // Her own wrong credentials surface instead of being masked by his
    // working connection.
    await assert.rejects(service.connect(mariaCredentials, "user-1", "user-2"));
    assert.equal(getConnections().length, 2);

    const result = await service.sync("user-1", undefined, "user-1");
    assert.equal(result.failedConnections, 1);
    assert.ok(matches.some((match) => match.externalId === "tx-joao-2"));

    const status = await service.status("user-1", "user-2");
    const mariaStatus = status.connections.find((entry) => entry.mine);
    const joaoStatus = status.connections.find((entry) => !entry.mine);
    assert.ok(mariaStatus?.lastError);
    assert.equal(joaoStatus?.lastError, null);

    const afterDisconnect = await service.disconnect("user-1", "user-2");
    assert.equal(getConnections().length, 1);
    assert.equal(afterDisconnect.connected, true);
    assert.equal(afterDisconnect.myConnection, null);
    assert.equal(afterDisconnect.connections[0]?.name, "João Silva");
  });

  it("a transfer between the two people is neutralized once, both legs together", async () => {
    const { service, matches } = setup({
      owners,
      logins,
      ownerNames: ["João Silva", "Maria Souza"],
      ownTransfersVisibility: "hide",
      debitsByItemId: {
        "item-joao": [
          {
            externalId: "tx-transfer-out",
            description: "PIX ENVIADO MARIA SOUZA",
            amount: 300,
            date: "2026-12-20",
            sourceBank: "Banco Alfa",
            receiver: { name: "Maria Souza" },
          },
        ],
        "item-maria": [
          {
            externalId: "tx-transfer-in",
            description: "PIX RECEBIDO JOAO SILVA",
            amount: 300,
            date: "2026-12-20",
            direction: "credit",
            sourceBank: "Banco Beta",
            payer: { name: "João Silva" },
          },
        ],
      },
    });

    await service.connect(joaoCredentials, "user-1", "user-1");
    await service.connect(mariaCredentials, "user-1", "user-2");
    await service.sync("user-1", undefined, "user-1");

    const legs = matches.filter((match) => match.externalId.startsWith("tx-transfer-"));
    assert.equal(legs.length, 2);
    assert.ok(legs.every((match) => match.status === "ignored"));
  });
});
