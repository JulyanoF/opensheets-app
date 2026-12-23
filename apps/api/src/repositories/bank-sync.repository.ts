import {
  bankCardExpenses,
  bankIncomeSchedules,
  bankSyncConnections,
  bankSyncMatches,
  bankSyncRules,
  db,
  user,
} from "@openmonetis/db";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { BankSyncRepository } from "../services/bank-sync.service";

// A connection belongs to one authenticated login (`authUserId`) feeding the
// shared account of the data owner (`userId`). Every write below is scoped
// to both, so one login can never replace or delete another login's
// credentials.
const ownConnection = (userId: string, authUserId: string) =>
  and(eq(bankSyncConnections.userId, userId), eq(bankSyncConnections.authUserId, authUserId));

export const bankSyncRepository: BankSyncRepository = {
  async listConnections(userId) {
    const rows = await db
      .select({
        connection: bankSyncConnections,
        authName: user.name,
        authEmail: user.email,
      })
      .from(bankSyncConnections)
      .innerJoin(user, eq(user.id, bankSyncConnections.authUserId))
      .where(eq(bankSyncConnections.userId, userId))
      .orderBy(asc(bankSyncConnections.createdAt));
    return rows.map((row) => ({
      ...row.connection,
      authName: row.authName,
      authEmail: row.authEmail,
    }));
  },
  async getConnection(userId, authUserId) {
    const [row] = await db
      .select()
      .from(bankSyncConnections)
      .where(ownConnection(userId, authUserId));
    return row ?? null;
  },
  async upsertConnection(data) {
    const [row] = await db
      .insert(bankSyncConnections)
      .values(data)
      .onConflictDoUpdate({
        target: [bankSyncConnections.userId, bankSyncConnections.authUserId],
        set: {
          clientIdEncrypted: data.clientIdEncrypted,
          clientSecretEncrypted: data.clientSecretEncrypted,
          itemIdsEncrypted: data.itemIdsEncrypted,
          lastError: null,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  },
  async updateOwnTransfersVisibility(userId, visibility) {
    // The show/hide choice is about the shared confirmation list, so it is
    // kept in step on every login connection of the account.
    await db
      .update(bankSyncConnections)
      .set({ ownTransfersVisibility: visibility, updatedAt: new Date() })
      .where(eq(bankSyncConnections.userId, userId));
  },
  async updateConnectionCredentials(userId, authUserId, data) {
    await db
      .update(bankSyncConnections)
      .set({ ...data, updatedAt: new Date() })
      .where(ownConnection(userId, authUserId));
  },
  async deleteConnection(userId, authUserId) {
    await db.delete(bankSyncConnections).where(ownConnection(userId, authUserId));
  },
  async updateSyncState(userId, authUserId, state) {
    await db
      .update(bankSyncConnections)
      .set({ ...state, updatedAt: new Date() })
      .where(ownConnection(userId, authUserId));
  },
  async listMatches(userId, statuses, limit) {
    return db
      .select()
      .from(bankSyncMatches)
      .where(
        and(eq(bankSyncMatches.userId, userId), inArray(bankSyncMatches.status, [...statuses])),
      )
      .orderBy(desc(bankSyncMatches.date), desc(bankSyncMatches.createdAt))
      .limit(limit);
  },
  async listUserIgnoredMatches(userId, limit, offset = 0) {
    // Only the old manual "Nenhum desses" marker; automatic ignores
    // (own transfer, card bill leg) carry different matched names.
    return db
      .select()
      .from(bankSyncMatches)
      .where(
        and(
          eq(bankSyncMatches.userId, userId),
          eq(bankSyncMatches.status, "ignored"),
          eq(bankSyncMatches.matchedName, "Ignorado pelo usuário"),
        ),
      )
      .orderBy(
        desc(bankSyncMatches.date),
        desc(bankSyncMatches.createdAt),
        desc(bankSyncMatches.id),
      )
      .limit(limit)
      .offset(offset);
  },
  async findMatch(userId, id) {
    const [row] = await db
      .select()
      .from(bankSyncMatches)
      .where(and(eq(bankSyncMatches.userId, userId), eq(bankSyncMatches.id, id)));
    return row ?? null;
  },
  async claimMatch(userId, id, expectedStatus, data) {
    const rows = await db
      .update(bankSyncMatches)
      .set({ ...data, updatedAt: new Date() })
      .where(
        and(
          eq(bankSyncMatches.userId, userId),
          eq(bankSyncMatches.id, id),
          eq(bankSyncMatches.status, expectedStatus),
        ),
      )
      .returning({ id: bankSyncMatches.id });
    return rows.length > 0;
  },
  async knownExternalIds(userId, externalIds, reprocessPending = false) {
    if (!externalIds.length) return new Set();
    const rows = await db
      .select({
        externalId: bankSyncMatches.externalId,
        status: bankSyncMatches.status,
        matchedName: bankSyncMatches.matchedName,
      })
      .from(bankSyncMatches)
      .where(
        and(eq(bankSyncMatches.userId, userId), inArray(bankSyncMatches.externalId, externalIds)),
      );
    // Auto-ignored rows are re-evaluated on the next sync: matching rules and
    // candidates change (e.g. December already baixado without real amount).
    // A manual month re-read also reprocesses pending rows; auto/confirmed
    // are never settled twice. A movement resolved with the old
    // "Nenhum desses" is known here and converted to a statement-named
    // lançamento when the sync screen opens, never re-read as pending.
    return new Set(
      rows
        .filter(
          (row) =>
            row.matchedName === "Ignorado pelo usuário" ||
            (row.status !== "ignored" && !(reprocessPending && row.status === "pending")),
        )
        .map((row) => row.externalId),
    );
  },
  async insertMatch(data) {
    const [row] = await db
      .insert(bankSyncMatches)
      .values(data)
      .onConflictDoUpdate({
        target: [bankSyncMatches.userId, bankSyncMatches.externalId],
        set: {
          description: data.description,
          amount: data.amount,
          date: data.date,
          status: data.status,
          direction: data.direction,
          sourceBank: data.sourceBank,
          personId: data.personId,
          candidates: data.candidates,
          matchedName: data.matchedName,
        },
      })
      .returning();
    return row ?? null;
  },
  async updateMatchSources(userId, sources) {
    if (!sources.length) return;
    // Batched queries for the whole backfill: a round-trip per row made
    // opening the pending list take seconds through the single-connection
    // pool, and one unbounded VALUES list would grow with the backlog.
    for (let start = 0; start < sources.length; start += 100) {
      const batch = sources.slice(start, start + 100);
      const values = sql.join(
        batch.map(
          (source) =>
            sql`(${source.externalId}, ${source.sourceBank}, ${source.personId ?? null}::uuid)`,
        ),
        sql`, `,
      );
      await db.execute(sql`
        update bank_sync_matches as match
        set source_bank = coalesce(source.source_bank, match.source_bank),
            person_id = coalesce(source.person_id, match.person_id),
            updated_at = now()
        from (values ${values}) as source(external_id, source_bank, person_id)
        where match.user_id = ${userId} and match.external_id = source.external_id
      `);
    }
  },
  async listRules(userId) {
    return db.select().from(bankSyncRules).where(eq(bankSyncRules.userId, userId));
  },
  async upsertRule(userId, descriptionKey, targetName) {
    await db
      .insert(bankSyncRules)
      .values({ userId, descriptionKey, targetName })
      .onConflictDoUpdate({
        target: [bankSyncRules.userId, bankSyncRules.descriptionKey],
        set: { targetName, updatedAt: new Date() },
      });
  },
  async deleteRule(userId, descriptionKey) {
    await db
      .delete(bankSyncRules)
      .where(
        and(eq(bankSyncRules.userId, userId), eq(bankSyncRules.descriptionKey, descriptionKey)),
      );
  },
  async deleteRules(userId, descriptionKeys) {
    for (let start = 0; start < descriptionKeys.length; start += 500) {
      await db
        .delete(bankSyncRules)
        .where(
          and(
            eq(bankSyncRules.userId, userId),
            inArray(bankSyncRules.descriptionKey, descriptionKeys.slice(start, start + 500)),
          ),
        );
    }
  },
  async listResolvedMatches(userId, limit) {
    // Receipt evidence only needs these fields; selecting the whole row
    // for up to 500 resolved movements would slow the sync screen.
    return db
      .select({
        id: bankSyncMatches.id,
        userId: bankSyncMatches.userId,
        externalId: bankSyncMatches.externalId,
        description: bankSyncMatches.description,
        amount: bankSyncMatches.amount,
        date: bankSyncMatches.date,
        status: bankSyncMatches.status,
        direction: bankSyncMatches.direction,
        sourceBank: bankSyncMatches.sourceBank,
        personId: bankSyncMatches.personId,
        candidates: bankSyncMatches.candidates,
        matchedName: bankSyncMatches.matchedName,
      })
      .from(bankSyncMatches)
      .where(
        and(
          eq(bankSyncMatches.userId, userId),
          inArray(bankSyncMatches.status, ["auto", "confirmed"]),
          eq(bankSyncMatches.direction, "credit"),
        ),
      )
      .orderBy(desc(bankSyncMatches.date), desc(bankSyncMatches.createdAt))
      .limit(limit);
  },
  async listNamedMatchDescriptions(userId) {
    return db
      .select({
        description: bankSyncMatches.description,
        matchedName: bankSyncMatches.matchedName,
      })
      .from(bankSyncMatches)
      .where(
        and(
          eq(bankSyncMatches.userId, userId),
          inArray(bankSyncMatches.status, ["auto", "confirmed"]),
          sql`${bankSyncMatches.candidates} @> '[{"namedNew": true}]'::jsonb`,
        ),
      )
      .orderBy(desc(bankSyncMatches.date), desc(bankSyncMatches.createdAt))
      .limit(500);
  },
  async upsertCardExpenses(userId, expenses) {
    for (const expense of expenses) {
      await db
        .insert(bankCardExpenses)
        .values({ userId, ...expense })
        .onConflictDoUpdate({
          target: [bankCardExpenses.userId, bankCardExpenses.externalId],
          set: {
            cardName: expense.cardName,
            sourceBank: expense.sourceBank,
            personId: expense.personId,
            description: expense.description,
            amount: expense.amount,
            date: expense.date,
            status: expense.status,
            installmentNumber: expense.installmentNumber,
            totalInstallments: expense.totalInstallments,
            billKey: expense.billKey,
            billDueDate: expense.billDueDate,
            updatedAt: new Date(),
          },
        });
    }
  },
  async listCardExpenses(userId, limit) {
    return db
      .select()
      .from(bankCardExpenses)
      .where(eq(bankCardExpenses.userId, userId))
      .orderBy(desc(bankCardExpenses.date), desc(bankCardExpenses.createdAt))
      .limit(limit);
  },
  async listIncomeSchedules(userId) {
    return db
      .select()
      .from(bankIncomeSchedules)
      .where(eq(bankIncomeSchedules.userId, userId))
      .orderBy(bankIncomeSchedules.createdAt);
  },
  async insertIncomeSchedule(data) {
    const [row] = await db.insert(bankIncomeSchedules).values(data).returning();
    return row;
  },
  async updateIncomeSchedule(userId, id, data) {
    const [row] = await db
      .update(bankIncomeSchedules)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(bankIncomeSchedules.userId, userId), eq(bankIncomeSchedules.id, id)))
      .returning();
    return row ?? null;
  },
  async deleteIncomeSchedule(userId, id) {
    const rows = await db
      .delete(bankIncomeSchedules)
      .where(and(eq(bankIncomeSchedules.userId, userId), eq(bankIncomeSchedules.id, id)))
      .returning({ id: bankIncomeSchedules.id });
    return rows.length > 0;
  },
  async updateMatch(userId, id, data) {
    const [row] = await db
      .update(bankSyncMatches)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(bankSyncMatches.userId, userId), eq(bankSyncMatches.id, id)))
      .returning();
    return row ?? null;
  },
  async updateMatches(userId, updates) {
    if (!updates.length) return;
    // One query for the whole batch (resolving many pendings at once).
    const values = sql.join(
      updates.map(
        (update) =>
          sql`(${update.id}::uuid, ${update.data.status}, ${update.data.matchedName}, ${JSON.stringify(update.data.candidates)}::jsonb)`,
      ),
      sql`, `,
    );
    await db.execute(sql`
      update bank_sync_matches as match
      set status = batch.status,
          matched_name = batch.matched_name,
          candidates = batch.candidates,
          updated_at = now()
      from (values ${values}) as batch(id, status, matched_name, candidates)
      where match.user_id = ${userId} and match.id = batch.id
    `);
  },
};
