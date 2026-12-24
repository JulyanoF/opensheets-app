import { db } from "@openmonetis/db";
import { sql } from "drizzle-orm";

export type OwnershipLookupInput = {
  userId: string;
  isTransfer: boolean;
  personId: string | null;
  categoryId: string | null;
  systemCategoryName: string | null;
  accountId: string | null;
  sourceAccountId: string | null;
  destinationAccountId: string | null;
  cardId: string | null;
  tagIds: string[];
  splitPersonIds: string[];
};

export type OwnershipLookup = {
  person: { id: string; name: string; status: string; role: string } | null;
  category: { id: string; name: string; type: string; isSystem: boolean } | null;
  accountOk: boolean;
  sourceAccountOk: boolean;
  destinationAccountOk: boolean;
  card: {
    id: string;
    name: string;
    status: string;
    closingDay: number | null;
    closingRuleType: string;
    closingOffsetDays: number | null;
    closingOffsetMode: string | null;
    closingDayPurchasesNextInvoice: boolean;
    dueDay: number;
    limit: string;
  } | null;
  ownedTagCount: number;
  splitPeople: Array<{ id: string; status: string; role: string }>;
};

/**
 * Every ownership check create/edit needs, in one statement. The service
 * used to run a serialized lookup per field (person, category, accounts,
 * card, tags, split people); at production round-trip latency that alone
 * cost most of a second on every save.
 */
export async function findOwnershipContextForUser(
  input: OwnershipLookupInput,
): Promise<OwnershipLookup> {
  const accountOk = (accountId: string | null) =>
    accountId
      ? sql`exists (select 1 from financial_accounts a where a.id = ${accountId} and a.user_id = ${input.userId} and a.is_archived = false)`
      : sql`true`;
  const result = await db.execute(sql`
    select
      (select row_to_json(p) from (
        select id, name, status, role from people
        where user_id = ${input.userId}
          and ${input.isTransfer ? sql`role = 'admin'` : sql`id = ${input.personId}`}
        limit 1
      ) p) as person,
      (select row_to_json(c) from (
        select id, name, type, is_system as "isSystem" from categories
        where user_id = ${input.userId}
          and ${
            input.isTransfer
              ? sql`name = ${input.systemCategoryName} and is_system = true`
              : sql`id = ${input.categoryId}`
          }
        limit 1
      ) c) as category,
      ${accountOk(input.accountId)} as "accountOk",
      ${accountOk(input.sourceAccountId)} as "sourceAccountOk",
      ${accountOk(input.destinationAccountId)} as "destinationAccountOk",
      ${
        input.cardId
          ? sql`(select row_to_json(k) from (
              select id, name, status, closing_day as "closingDay",
                closing_rule_type as "closingRuleType",
                closing_offset_days as "closingOffsetDays",
                closing_offset_mode as "closingOffsetMode",
                closing_day_purchases_next_invoice as "closingDayPurchasesNextInvoice",
                due_day as "dueDay", "limit"
              from cards where id = ${input.cardId} and user_id = ${input.userId}
              limit 1
            ) k)`
          : sql`null`
      } as card,
      ${
        input.tagIds.length
          ? sql`(select count(*)::int from tags where user_id = ${input.userId} and id in (${sql.join(
              input.tagIds.map((id) => sql`${id}`),
              sql`, `,
            )}))`
          : sql`0`
      } as "ownedTagCount",
      ${
        input.splitPersonIds.length
          ? sql`coalesce((select jsonb_agg(jsonb_build_object('id', id, 'status', status, 'role', role)) from people where user_id = ${input.userId} and id in (${sql.join(
              input.splitPersonIds.map((id) => sql`${id}`),
              sql`, `,
            )})), '[]'::jsonb)`
          : sql`'[]'::jsonb`
      } as "splitPeople"
  `);
  return result.rows[0] as OwnershipLookup;
}
