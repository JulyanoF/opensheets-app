import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type BankSyncMatchRecord,
  type BankSyncRepository,
  createBankSyncService,
} from "./bank-sync.service";

function setup() {
  const matches: BankSyncMatchRecord[] = [];
  let connection: Parameters<BankSyncRepository["upsertConnection"]>[0] | null = null;
  const settled: string[] = [];
  const rules: Array<{ descriptionKey: string; targetName: string }> = [];
  const repository: BankSyncRepository = {
    async getConnection() {
      return connection ? { ...connection, lastSyncAt: null, lastError: null } : null;
    },
    async upsertConnection(data) {
      connection = data;
      return { ...data, lastSyncAt: null, lastError: null };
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
    async knownExternalIds(_userId, ids) {
      return new Set(matches.map((match) => match.externalId).filter((id) => ids.includes(id)));
    },
    async insertMatch(data) {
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
        settled.push(candidate.id);
      },
    },
    {
      secret: "test-secret-with-at-least-32-characters",
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      gateway: {
        async listDebits() {
          return [
            {
              externalId: "tx-1",
              description: "PAGAMENTO ENERGIA ELETRICA",
              amount: 150,
              date: "2026-12-20",
            },
            { externalId: "tx-2", description: "PAGAMENTO", amount: 200, date: "2026-12-20" },
            { externalId: "tx-3", description: "MERCADO", amount: 87.5, date: "2026-12-21" },
          ];
        },
      },
    },
  );
  return { service, matches, settled, rules, getConnection: () => connection };
}

describe("bank sync service", () => {
  it("settles the clear match, asks about the ambiguous one and ignores the rest", async () => {
    const { service, settled, getConnection } = setup();
    const result = await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    assert.deepEqual(result, { read: 3, settled: 1, pending: 1 });
    assert.deepEqual(settled, ["rule-1:2026-12-20"]);
    assert.ok(!getConnection()?.clientSecretEncrypted.includes("client-secret-123"));

    const status = await service.status("user-1");
    assert.equal(status.pending.length, 1);
    assert.equal(status.pending[0]?.candidates.length, 2);

    const confirmed = await service.confirm(status.pending[0]!.id, "b", "user-1");
    assert.equal(confirmed.pending.length, 0);
    assert.deepEqual(settled, ["rule-1:2026-12-20", "b"]);
  });

  it("does not settle the same bank debit twice", async () => {
    const { service, settled } = setup();
    await service.connect(
      { clientId: "client-id-123", clientSecret: "client-secret-123", itemIds: ["item-123456"] },
      "user-1",
    );
    const again = await service.sync("user-1");
    assert.deepEqual(again, { read: 3, settled: 0, pending: 0 });
    assert.equal(settled.length, 1);
  });
});
