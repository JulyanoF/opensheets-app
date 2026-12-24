import {
  categories,
  db,
  recurringTransactionOccurrences as occurrences,
  people,
  recurringTransactionRuleTags,
  recurringTransactionRules as rules,
  settlementEvents,
  transactionSplits,
  transactions,
  transactionTags,
} from "@openmonetis/db";
import { resolveDueDate } from "@openmonetis/domain/due-date-rules";
import { getRecurringDueDate } from "@openmonetis/domain/recurring-expenses";
import { isActiveRecurringOccurrence } from "@openmonetis/domain/recurring-transactions";
import {
  type LateChargeSource,
  type OccurrenceOverride,
  planLateCharge,
  planSettlement,
  SettlementError,
} from "@openmonetis/domain/settlements";
import { getCurrentDateInBrazil } from "@openmonetis/shared/date-time";
import { and, asc, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { dueDateRulesRepository } from "./due-date-rules.repository";
import { synchronizePendingExternalExpensesForTransactions } from "./external-expenses.repository";
import { lockRecurringVersionsForUser } from "./recurring-transactions.repository";

export const effectiveTransactionAmountSql = sql<string>`case when ${transactions.isSettled} then coalesce(${transactions.settledAmount}, ${transactions.amount}) else ${transactions.amount} end`;
/** Interest and fines paid with a transaction and recorded as their own expense. */
// The outer columns are qualified by hand: Drizzle drops the table name in single-table selects,
// which would make them resolve to the subquery's own rows.
export const lateChargeAmountSql = sql<string>`coalesce((select sum(abs(late_charge.amount)) from transactions late_charge where late_charge.late_charge_source_transaction_id = "transactions"."id" and late_charge.user_id = "transactions"."user_id"), 0)`;
export const effectiveSplitAmountSql = sql<string>`coalesce(${transactionSplits.settledAmount}, ${transactionSplits.amount})`;
export function recurringOccurrenceOverridesSqlBetween(from: string | null, to: string | null) {
  // Bounding the aggregate matters once a series has years of settled
  // occurrences: unbounded, every rule row carries its whole history as
  // JSON on every list/bills/invoices read.
  const range = sql`${from ? sql` and o.purchase_date >= ${from}` : sql``}${
    to ? sql` and o.purchase_date <= ${to}` : sql``
  }`;
  return sql<
    Record<string, OccurrenceOverride>
  >`coalesce((select jsonb_object_agg(to_char(o.purchase_date, 'YYYY-MM-DD'), jsonb_build_object('isSettled', o.is_settled, 'frozenDueDate', to_char(o.frozen_due_date, 'YYYY-MM-DD'), 'dueDateAdjustment', o.due_date_adjustment, 'dueDateRuleExcluded', o.due_date_rule_excluded, 'amount', o.settled_amount, 'settledDate', to_char(o.settled_date, 'YYYY-MM-DD'), 'accountId', o.account_id, 'allocations', o.settled_allocations, 'lateChargeAmount', (select sum(abs(late_charge.amount)) from transactions late_charge where late_charge.late_charge_source_occurrence_id = o.id and late_charge.user_id = o.user_id))) from recurring_transaction_occurrences o where o.user_id = ${rules.userId} and o.recurring_series_id = ${rules.seriesId}${range}), '{}'::jsonb)`.as(
    "occurrence_overrides",
  );
}
export const recurringOccurrenceOverridesSql = recurringOccurrenceOverridesSqlBetween(null, null);

/** Interest and fines paid together with a bill, recorded as their own expense. */
export type LateChargeInput = { amount: number; categoryId: string };

export async function settlePersistedTransactions(input: {
  ids: string[];
  userId: string;
  isSettled: boolean;
  date: Date;
  amount?: number;
  accountId?: string;
  lateCharge?: LateChargeInput;
  /** Amend an already-settled amount (accumulating card bill payments). */
  amendSettledAmount?: boolean;
}) {
  // Cached reader: rule versions change only on explicit edits, and the
  // frozen due date written below tolerates the same short window every
  // read path already uses.
  const dueDateVersions = await dueDateRulesRepository.listVersions(input.userId);
  return db.transaction(async (tx) => {
    // One read for the rows, their splits, the owner role, the settlement
    // account check and external-expense relevance: each extra statement
    // is a serialized round-trip in production (~125ms), and swipe-to-
    // settle is the most frequent mutation in the app.
    const rows = await tx
      .select({
        ...getTableColumns(transactions),
        shares: sql<
          Array<{
            id: string;
            personId: string;
            amount: string;
            role: "admin" | "external";
          }>
        >`coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'personId', s.person_id, 'amount', s.amount, 'role', p.role)) from transaction_splits s inner join people p on p.id = s.person_id and p.user_id = ${input.userId} where s.transaction_id = "transactions"."id" and s.user_id = ${input.userId}), '[]'::jsonb)`.as(
          "shares",
        ),
        ownerRole: sql<
          "admin" | "external" | null
        >`(select p.role from people p where p.id = "transactions"."person_id" and p.user_id = ${input.userId})`.as(
          "owner_role",
        ),
        accountOk: input.accountId
          ? sql<boolean>`exists (select 1 from financial_accounts a where a.id = ${input.accountId} and a.user_id = ${input.userId} and a.is_archived = false)`.as(
              "account_ok",
            )
          : sql<boolean>`true`.as("account_ok"),
        externalRelevant:
          sql<boolean>`exists (select 1 from person_connections pc where pc.owner_user_id = ${input.userId} and pc.status = 'active') or exists (select 1 from external_expenses ee where ee.owner_user_id = ${input.userId} and (ee.source_transaction_id = "transactions"."id" or (ee.source_series_id is not null and ee.source_series_id = "transactions"."series_id")))`.as(
            "external_relevant",
          ),
      })
      .from(transactions)
      .where(and(eq(transactions.userId, input.userId), inArray(transactions.id, input.ids)))
      .orderBy(asc(transactions.id))
      .for("update");
    if (rows.length !== new Set(input.ids).size) return [];
    if (input.amount !== undefined && rows.length !== 1)
      throw new SettlementError("SETTLEMENT_AMOUNT_REQUIRES_SINGLE");
    if (input.lateCharge && (!input.isSettled || rows.length !== 1))
      throw new SettlementError("LATE_CHARGE_REQUIRES_SINGLE");
    if (rows.some((row) => row.cardId || row.type === "transfer" || row.origin !== "regular"))
      throw new SettlementError("SETTLEMENT_UNSUPPORTED");
    if (input.accountId && !rows[0]?.accountOk)
      throw new SettlementError("SETTLEMENT_ACCOUNT_NOT_FOUND");

    type WritePlan = {
      row: (typeof rows)[number];
      plan: ReturnType<typeof planSettlement> | null;
      originalAccount: string | null | undefined;
      resolution: ReturnType<typeof resolveDueDate> | null;
    };
    const writes: WritePlan[] = [];
    for (const row of rows) {
      if (!input.isSettled && row.isSettled !== true) continue;
      // A bill settled before the bank was connected has no real amount yet:
      // confirming again with the bank amount amends that settlement instead
      // of failing. Accumulating card bill payments amend explicitly.
      if (
        input.isSettled &&
        row.isSettled === true &&
        !(
          input.amount !== undefined &&
          (row.settledAmount == null ||
            (input.amendSettledAmount &&
              Math.abs(Math.abs(Number(row.settledAmount)) - Math.abs(input.amount)) >= 0.005))
        )
      )
        throw new SettlementError("SETTLEMENT_ALREADY_CONFIRMED");
      const [lastConfirm] = !input.isSettled
        ? await tx
            .select({ snapshot: settlementEvents.snapshot })
            .from(settlementEvents)
            .where(
              and(
                eq(settlementEvents.userId, input.userId),
                eq(settlementEvents.transactionId, row.id),
                eq(settlementEvents.action, "confirm"),
              ),
            )
            .orderBy(desc(settlementEvents.createdAt))
            .limit(1)
        : [];
      const originalAccount = (
        lastConfirm?.snapshot as { before?: { accountId?: string | null } } | undefined
      )?.before?.accountId;
      const plan = input.isSettled
        ? planSettlement({
            expectedAmount: row.amount,
            amount: input.amount,
            date: date(input.date),
            today: getCurrentDateInBrazil(),
            allocations: row.shares.length
              ? row.shares
              : [{ personId: row.personId, amount: row.amount, role: row.ownerRole ?? undefined }],
          })
        : null;
      const resolution = input.isSettled
        ? resolveDueDate(
            {
              dueDate: row.dueDate ? date(row.dueDate) : null,
              type: row.type,
              origin: row.origin,
              paymentMethod: row.paymentMethod,
              transactionId: row.id,
              excluded: row.dueDateRuleExcluded,
            },
            dueDateVersions,
          )
        : null;
      writes.push({ row, plan, originalAccount, resolution });
    }

    if (writes.length) {
      // Event insert, transaction update and split updates for every row
      // in a single statement (data-modifying CTEs), instead of three
      // serialized round-trips per row.
      const ctes = writes.flatMap(({ row, plan, originalAccount, resolution }, index) => {
        const snapshot = JSON.stringify({
          target: {
            id: row.id,
            name: row.name,
            type: row.type,
            purchaseDate: date(row.purchaseDate),
          },
          before: { amount: row.settledAmount, date: row.settledDate, accountId: row.accountId },
          after: plan,
          expectedAmount: row.amount,
          lateCharge: input.lateCharge ?? null,
        });
        const accountAssignment = input.isSettled
          ? input.accountId
            ? sql`, account_id = ${input.accountId}`
            : sql``
          : originalAccount !== undefined
            ? sql`, account_id = ${originalAccount}`
            : sql``;
        const parts = [
          sql`event_${sql.raw(String(index))} as (
            insert into settlement_events (user_id, transaction_id, action, snapshot)
            values (${input.userId}, ${row.id}, ${input.isSettled ? "confirm" : "undo"}, ${snapshot}::jsonb)
            returning id
          )`,
          sql`tx_${sql.raw(String(index))} as (
            update transactions set
              frozen_due_date = ${resolution?.dueDate ?? null},
              due_date_adjustment = ${resolution?.dueDateAdjustment ? JSON.stringify(resolution.dueDateAdjustment) : null}::jsonb,
              is_settled = ${input.isSettled},
              settled_amount = ${plan?.amount ?? null}::numeric,
              settled_date = ${plan ? input.date.toISOString() : null},
              boleto_payment_date = ${
                input.isSettled && row.paymentMethod === "boleto" ? input.date.toISOString() : null
              },
              updated_at = now()
              ${accountAssignment}
            where id = ${row.id} and user_id = ${input.userId}
            returning id
          )`,
        ];
        if (row.shares.length) {
          const cases = row.shares.map(
            (share) =>
              sql`when id = ${share.id} then ${
                plan?.allocations.find((allocation) => allocation.personId === share.personId)
                  ?.amount ?? null
              }::numeric`,
          );
          parts.push(
            sql`splits_${sql.raw(String(index))} as (
              update transaction_splits
              set settled_amount = case ${sql.join(cases, sql` `)} end
              where id in (${sql.join(
                row.shares.map((share) => sql`${share.id}`),
                sql`, `,
              )}) and user_id = ${input.userId}
              returning id
            )`,
          );
        }
        return parts;
      });
      await tx.execute(sql`with ${sql.join(ctes, sql`, `)} select 1`);
    }

    for (const { row } of writes) {
      if (input.isSettled && input.lateCharge) {
        const tagIds = await tx
          .select({ tagId: transactionTags.tagId })
          .from(transactionTags)
          .where(
            and(
              eq(transactionTags.transactionId, row.id),
              eq(transactionTags.userId, input.userId),
            ),
          );
        await insertLateCharge(tx, {
          userId: input.userId,
          source: { ...row, name: row.name },
          charge: input.lateCharge,
          date: input.date,
          accountId: input.accountId ?? row.accountId,
          tagIds: tagIds.map((tag) => tag.tagId),
          link: { lateChargeSourceTransactionId: row.id },
        });
      }
      if (!input.isSettled)
        await tx
          .delete(transactions)
          .where(
            and(
              eq(transactions.userId, input.userId),
              eq(transactions.lateChargeSourceTransactionId, row.id),
            ),
          );
    }
    if (rows.some((row) => row.externalRelevant))
      await synchronizePendingExternalExpensesForTransactions(
        tx,
        input.userId,
        rows.map((row) => row.id),
        new Set(),
        rows.map((row) => ({ id: row.id, seriesId: row.seriesId })),
      );
    return rows.map(({ id }) => ({ id }));
  });
}

export async function settleRecurringTransaction(input: {
  id: string;
  purchaseDate: Date;
  userId: string;
  isSettled: boolean;
  date: Date;
  amount?: number;
  accountId?: string;
  lateCharge?: LateChargeInput;
  /** Amend an already-settled amount (accumulating card bill payments). */
  amendSettledAmount?: boolean;
  /**
   * Required to confirm a transfer occurrence: locks the source account and fails when it cannot
   * cover the amount, inside the same database transaction.
   */
  assertTransferBalance?: (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
    sourceAccountId: string,
    amount: number,
  ) => Promise<void>;
}) {
  return db.transaction(async (tx) => {
    const versions = await lockRecurringVersionsForUser(tx, input.id, input.userId);
    const rule = versions.find((row) => row.id === input.id);
    if (
      !rule ||
      !isActiveRecurringOccurrence(
        {
          ...rule,
          dueDate: rule.dueDate ? date(rule.dueDate) : null,
          startDate: date(rule.startDate),
          endDate: rule.endDate ? date(rule.endDate) : null,
          recurrenceEndDate: rule.recurrenceEndDate ? date(rule.recurrenceEndDate) : null,
          anchorDate: date(rule.anchorDate),
        },
        date(input.purchaseDate),
      )
    )
      return null;
    if (rule.paymentMethod === "credit_card") throw new SettlementError("SETTLEMENT_UNSUPPORTED");
    if (input.lateCharge && !input.isSettled)
      throw new SettlementError("LATE_CHARGE_REQUIRES_SINGLE");
    // A transfer moves exactly its amount between its own two accounts.
    if (
      rule.type === "transfer" &&
      (input.accountId ||
        (input.amount !== undefined && Math.abs(input.amount) !== Math.abs(Number(rule.amount))))
    )
      throw new SettlementError("SETTLEMENT_UNSUPPORTED");
    // Account check, previous occurrence, split shares and owner role in
    // one statement: each was a serialized round-trip on every recurring
    // settle/reopen.
    const contextResult = await tx.execute(sql`
      select
        ${input.accountId ? sql`exists (select 1 from financial_accounts a where a.id = ${input.accountId} and a.user_id = ${input.userId} and a.is_archived = false)` : sql`true`} as account_ok,
        (select row_to_json(o) from (
          select id, is_settled as "isSettled", settled_amount as "settledAmount",
            account_id as "accountId", due_date_rule_excluded as "dueDateRuleExcluded"
          from recurring_transaction_occurrences
          where user_id = ${input.userId} and recurring_series_id = ${rule.seriesId}
            and purchase_date = ${date(input.purchaseDate)}
          limit 1
        ) o) as previous,
        coalesce((select jsonb_agg(jsonb_build_object(
            'personId', s.person_id, 'amount', s.amount, 'role', p.role))
          from recurring_transaction_splits s
          inner join people p on p.id = s.person_id and p.user_id = ${input.userId}
          where s.recurring_rule_id = ${rule.id} and s.user_id = ${input.userId}
        ), '[]'::jsonb) as shares,
        (select p.role from people p
          where p.id = ${rule.personId} and p.user_id = ${input.userId}) as owner_role
    `);
    const context = contextResult.rows[0] as {
      account_ok: boolean;
      previous: {
        id: string;
        isSettled: boolean;
        settledAmount: string | null;
        accountId: string | null;
        dueDateRuleExcluded: boolean;
      } | null;
      shares: Array<{ personId: string; amount: string; role: "admin" | "external" }>;
      owner_role: "admin" | "external" | null;
    };
    if (input.accountId && !context.account_ok)
      throw new SettlementError("SETTLEMENT_ACCOUNT_NOT_FOUND");
    const previous = context.previous ?? undefined;
    if (
      input.isSettled &&
      previous?.isSettled &&
      !(
        input.amount !== undefined &&
        (previous.settledAmount == null ||
          (input.amendSettledAmount &&
            Math.abs(Math.abs(Number(previous.settledAmount)) - Math.abs(input.amount)) >= 0.005))
      )
    )
      throw new SettlementError("SETTLEMENT_ALREADY_CONFIRMED");
    if (input.isSettled && rule.type === "transfer") {
      if (!rule.sourceAccountId || !input.assertTransferBalance)
        throw new SettlementError("SETTLEMENT_UNSUPPORTED");
      await input.assertTransferBalance(tx, rule.sourceAccountId, Math.abs(Number(rule.amount)));
    }
    if (!input.isSettled && (previous?.isSettled ?? rule.isSettled) !== true)
      return { recurringRuleId: rule.id };
    const shares = context.shares;
    const owner = context.owner_role ? { role: context.owner_role } : undefined;
    const plan = input.isSettled
      ? planSettlement({
          expectedAmount: rule.amount,
          amount: input.amount,
          date: date(input.date),
          today: getCurrentDateInBrazil(),
          allocations: shares.length
            ? shares
            : [{ personId: rule.personId, amount: rule.amount, role: owner?.role }],
        })
      : null;
    await tx.insert(settlementEvents).values({
      userId: input.userId,
      recurringSeriesId: rule.seriesId,
      occurrenceDate: input.purchaseDate,
      action: input.isSettled ? "confirm" : "undo",
      snapshot: {
        target: {
          seriesId: rule.seriesId,
          ruleId: rule.id,
          name: rule.name,
          type: rule.type,
          purchaseDate: date(input.purchaseDate),
        },
        before: previous ?? null,
        after: plan,
        expectedAmount: rule.amount,
        lateCharge: input.lateCharge ?? null,
      },
    });
    const dueDateVersions = await dueDateRulesRepository.listVersions(input.userId);
    const originalDueDate = getRecurringDueDate(
      rule.dueDate ? date(rule.dueDate) : null,
      date(input.purchaseDate),
    );
    const resolution = input.isSettled
      ? resolveDueDate(
          {
            dueDate: originalDueDate,
            type: rule.type,
            paymentMethod: rule.paymentMethod,
            seriesId: rule.seriesId,
            excluded: previous?.dueDateRuleExcluded ?? rule.dueDateRuleExcluded,
          },
          dueDateVersions,
        )
      : null;
    const values = {
      frozenDueDate: resolution?.dueDate ? new Date(`${resolution.dueDate}T00:00:00.000Z`) : null,
      dueDateAdjustment: resolution?.dueDateAdjustment ?? null,
      userId: input.userId,
      recurringRuleId: rule.id,
      recurringSeriesId: rule.seriesId,
      purchaseDate: input.purchaseDate,
      isSettled: input.isSettled,
      settledDate: plan ? input.date : null,
      settledAmount: plan?.amount ?? null,
      settledAllocations: plan?.allocations ?? null,
      accountId:
        input.isSettled && rule.type !== "transfer"
          ? (input.accountId ?? previous?.accountId ?? rule.accountId)
          : null,
      boletoPaymentDate: input.isSettled && rule.paymentMethod === "boleto" ? input.date : null,
    };
    if (!input.isSettled && previous)
      await tx
        .delete(transactions)
        .where(
          and(
            eq(transactions.userId, input.userId),
            eq(transactions.lateChargeSourceOccurrenceId, previous.id),
          ),
        );
    const [result] = await tx
      .insert(occurrences)
      .values(values)
      .onConflictDoUpdate({
        target: [occurrences.recurringSeriesId, occurrences.purchaseDate],
        set: { ...values, updatedAt: new Date() },
      })
      .returning({ id: occurrences.id, recurringRuleId: occurrences.recurringRuleId });
    if (input.isSettled && input.lateCharge && result) {
      const tagIds = await tx
        .select({ tagId: recurringTransactionRuleTags.tagId })
        .from(recurringTransactionRuleTags)
        .where(
          and(
            eq(recurringTransactionRuleTags.recurringRuleId, rule.id),
            eq(recurringTransactionRuleTags.userId, input.userId),
          ),
        );
      await insertLateCharge(tx, {
        userId: input.userId,
        source: { ...rule, origin: "regular", name: rule.name },
        charge: input.lateCharge,
        date: input.date,
        accountId: values.accountId,
        tagIds: tagIds.map((tag) => tag.tagId),
        link: { lateChargeSourceOccurrenceId: result.id },
      });
    }
    return result ? { recurringRuleId: result.recurringRuleId } : undefined;
  });
}
type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Records the interest and fines paid with a bill as an expense of the account owner, in the
 * category the user picked, linked to the bill so undoing or deleting it removes them too.
 */
async function insertLateCharge(
  tx: DatabaseTransaction,
  input: {
    userId: string;
    source: LateChargeSource & { name: string };
    charge: LateChargeInput;
    date: Date;
    accountId: string | null;
    tagIds: string[];
    link: { lateChargeSourceTransactionId: string } | { lateChargeSourceOccurrenceId: string };
  },
) {
  const [category] = await tx
    .select({ type: categories.type, isSystem: categories.isSystem })
    .from(categories)
    .where(and(eq(categories.id, input.charge.categoryId), eq(categories.userId, input.userId)));
  const plan = planLateCharge({
    source: input.source,
    amount: input.charge.amount,
    settledDate: date(input.date),
    category: category ?? null,
  });
  const [owner] = await tx
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.userId, input.userId), eq(people.role, "admin")))
    .orderBy(asc(people.createdAt))
    .limit(1);
  if (!owner || !input.accountId || !input.source.paymentMethod)
    throw new SettlementError("LATE_CHARGE_UNSUPPORTED");
  const [created] = await tx
    .insert(transactions)
    .values({
      userId: input.userId,
      personId: owner.id,
      type: "expense",
      origin: "lateCharge",
      condition: "single",
      paymentMethod: input.source.paymentMethod,
      name: plan.name,
      amount: plan.amount,
      settledAmount: plan.amount,
      settledDate: input.date,
      purchaseDate: input.date,
      period: plan.period,
      accountId: input.accountId,
      categoryId: input.charge.categoryId,
      boletoPaymentDate: input.source.paymentMethod === "boleto" ? input.date : null,
      isSettled: true,
      ...input.link,
    })
    .returning({ id: transactions.id });
  if (created && input.tagIds.length)
    await tx
      .insert(transactionTags)
      .values(
        input.tagIds.map((tagId) => ({ userId: input.userId, transactionId: created.id, tagId })),
      );
}

function date(value: Date) {
  return value.toISOString().slice(0, 10);
}
