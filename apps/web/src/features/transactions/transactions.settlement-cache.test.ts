import assert from "node:assert/strict";
import test from "node:test";
import type { TransactionOutput } from "@openmonetis/validators/transactions";
import { applySettlementToCachedTransactions } from "./transactions.settlement-cache";

const item = {
  id: "a",
  recordId: "a",
  isSettled: false,
  settledDate: null,
  settledAmount: null,
  plannedAmount: 120,
  accountId: "acc-1",
  boletoPaymentDate: null,
  lateChargeAmount: 0,
} as unknown as TransactionOutput;
const other = { ...item, id: "b", recordId: "b" } as TransactionOutput;

test("settle flips only the matched row in a cached list page", () => {
  const page = { items: [item, other], total: 2, page: 1, pageSize: 30 };
  const next = applySettlementToCachedTransactions(page, (entry) => entry.recordId === "a", {
    isSettled: true,
    settledDate: "2026-12-24",
    settledAmount: 125,
    accountId: "acc-2",
  }) as typeof page;
  assert.equal(next.items[0]?.isSettled, true);
  assert.equal(next.items[0]?.settledAmount, 125);
  assert.equal(next.items[0]?.accountId, "acc-2");
  assert.equal(next.items[1], other);
});

test("reopen clears settlement fields on the matched detail", () => {
  const settled = {
    ...item,
    isSettled: true,
    settledDate: "2026-12-20",
    settledAmount: 120,
    lateChargeAmount: 5,
  } as TransactionOutput;
  const next = applySettlementToCachedTransactions(settled, (entry) => entry.recordId === "a", {
    isSettled: false,
  }) as TransactionOutput;
  assert.equal(next.isSettled, false);
  assert.equal(next.settledDate, null);
  assert.equal(next.settledAmount, null);
  assert.equal(next.lateChargeAmount, 0);
});

test("unmatched payloads keep their reference", () => {
  const page = { items: [other], total: 1, page: 1, pageSize: 30 };
  assert.equal(
    applySettlementToCachedTransactions(page, (entry) => entry.recordId === "a", {
      isSettled: true,
    }),
    page,
  );
  assert.equal(
    applySettlementToCachedTransactions(undefined, () => true, { isSettled: true }),
    undefined,
  );
});
