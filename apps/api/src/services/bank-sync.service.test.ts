import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type BankSyncMatchRecord,
  type BankSyncRepository,
  createBankSyncService,
} from "./bank-sync.service";

function setup(options: { failSettleFor?: string } = {}) {
  const matches: BankSyncMatchRecord[] = [];
  let connection: Parameters<BankSyncRepository["upsertConnection"]>[0] | null = null;
  const settled: string[] = [];
  const rules: Array<{ descriptionKey: string; targetName: string }> = [];
  const cardExpenses: Array<Record<string, unknown> & { externalId: string }> = [];
  const repository: BankSyncRepository = {
    async getConnection() {
      return connection ? { ...connection, lastSyncAt: null, lastError: null } : null;
    },
    async upsertConnection(data) {
      connection = data;
      return { ...data, lastSyncAt: null, lastError: null };
    },
    async updateConnectionCredentials(_userId, data) {
      if (connection) Object.assign(connection, data);
    },
    async deleteConnection() {
      connection = null;
    },
    async updateSyncState() {},
    async listMatches(_userId, statuses) {
      return matches.filter((match) => statuses.includes(match.status));
    },
    async findMatch(_userId, id) {
      return matches.find((match) => match.id === id) ?? null;
    },
    async knownExternalIds(_userId, ids, reprocessPending = false) {
      return new Set(
        matches
          .filter(
            (match) =>
              match.status !== "ignored" && !(reprocessPending && match.status === "pending"),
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
      async settle(_userId, candidate) {
        if (candidate.id === options.failSettleFor) throw new Error("Invalid settlement");
        settled.push(candidate.id);
      },
    },
    {
      secret: "test-secret-with-at-least-32-characters",
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      gateway: {
        async listDebits() {
          return {
            cardExpenses: [
              {
                externalId: "card-tx-1",
                cardName: "Nubank",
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
                cardName: "Nubank",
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
            debits: [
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
    rules,
    getConnection: () => connection,
    setConnection: (value: typeof connection) => {
      connection = value;
    },
  };
}

describe("bank sync service", () => {
  it("settles the clear match, asks about the ambiguous one and ignores the rest", async () => {
    const { service, settled, getConnection } = setup();
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.deepEqual(result, { read: 3, settled: 1, pending: 1, month: null, cardExpenses: 2 });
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
    assert.equal(status.pending.length, 1);
    assert.equal(status.pending[0]?.candidates.length, 2);
    // Card purchases group by bill, newest first, with totals and installments.
    assert.equal(status.cardBills.length, 2);
    assert.equal(status.cardBills[0]?.dueDate, "2027-01-20");
    assert.equal(status.cardBills[0]?.expenses[0]?.status, "pending");
    assert.equal(status.cardBills[1]?.total, 120.5);
    assert.equal(status.cardBills[1]?.expenses[0]?.installmentNumber, 2);
    assert.equal(status.cardBills[1]?.expenses[0]?.totalInstallments, 6);

    const confirmed = await service.confirm(status.pending[0]!.id, "b", "user-1");
    assert.equal(confirmed.pending.length, 0);
    assert.deepEqual(settled, ["rule-1:2026-12-20", "b"]);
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
    const confirmed = await service.confirm(pending.id, "c", "user-1");
    assert.equal(confirmed.pending.length, 0);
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
    assert.equal(result.pending, 2);
    assert.deepEqual(settled, []);
    const status = await service.status("user-1");
    assert.equal(status.pending.length, 2);
  });

  it("does not settle the same bank debit twice", async () => {
    const { service, settled } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const again = await service.sync("user-1");
    assert.deepEqual(again, { read: 3, settled: 0, pending: 0, month: null, cardExpenses: 2 });
    assert.equal(settled.length, 1);
  });
});

describe("bank sync manual month", () => {
  it("re-reads the marked month and reprocesses ignored/pending rows", async () => {
    const { service, settled, matches } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    // December debits were read; a manual November re-read must not settle
    // them again (auto/confirmed are never reprocessed), and must report month.
    const november = await service.sync("user-1", "2026-11");
    assert.equal(november.month, "2026-11");
    assert.equal(november.settled, 0);
    assert.equal(settled.length, 1);
    // Pending December row is reprocessed on a manual December re-read and
    // stays pending (still ambiguous), without duplicating the match row.
    const before = matches.length;
    const december = await service.sync("user-1", "2026-12");
    assert.equal(december.month, "2026-12");
    assert.equal(december.pending, 1);
    assert.equal(matches.length, before);
    await assert.rejects(() => service.sync("user-1", "2027-01"), /mês atual/);
  });
});
