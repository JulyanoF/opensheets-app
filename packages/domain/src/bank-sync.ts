import { getDescriptionSimilarity } from "./reconciliation";

export const bankSyncProviders = ["pluggy"] as const;
export const bankSyncMatchStatuses = ["pending", "auto", "confirmed", "ignored"] as const;
export type BankSyncMatchStatus = (typeof bankSyncMatchStatuses)[number];
export const bankSyncToleranceDays = 10;
/**
 * Bills are often paid as soon as the boleto arrives, weeks before the due
 * date (Conta de luz due on the 20th, paid on the 28th of the previous month = 22
 * days early). Early payments get a wider window, used only when nothing
 * matches inside the normal tolerance, so a neighbouring month's entry of
 * the same bill never steals the match.
 */
export const bankSyncEarlyToleranceDays = 31;
export const bankSyncLookbackDays = 45;
/** Approximate bills (luz, água) may differ from the configured amount by this much. */
export const bankSyncApproximateToleranceRatio = 0.35;
export const bankSyncApproximateToleranceFloor = 40;

export type BankSyncCandidateKind = "expense" | "invoice" | "transfer" | "income";
export type BankSyncDirection = "debit" | "credit";

export type BankSyncMatchCandidate = {
  id: string;
  name: string;
  amount: number;
  dueDate: string | null;
  purchaseDate: string;
  kind: BankSyncCandidateKind;
  /** Already marked paid in the app but without the real bank amount yet. */
  alreadySettled?: boolean;
  settledDate?: string | null;
};

export type BankSyncDecision<T extends BankSyncMatchCandidate> = {
  status: "none" | "single" | "multiple";
  automatic: boolean;
  suggested: T | null;
  candidates: T[];
  reason:
    | "learned"
    | "invoice"
    | "transfer"
    | "income"
    | "exact"
    | "approximate"
    | "ambiguous"
    | "none";
};

/**
 * Income payment schedule ("dias de pagamento"): when salary/13º is expected,
 * so a bank credit can be linked to the right expected date even when the
 * user never created the income lançamento by hand. Fixed days (5 and 20) or
 * the nth business day of the month (quinto dia útil). Thirteenth salary is
 * the same schedule restricted to its parcel months (e.g. November/December).
 */
export const incomeScheduleKinds = ["salary", "thirteenth"] as const;
export type IncomeScheduleKind = (typeof incomeScheduleKinds)[number];
export const incomeScheduleRuleTypes = ["fixed_days", "business_day"] as const;
export type IncomeScheduleRuleType = (typeof incomeScheduleRuleTypes)[number];

export type IncomeSchedule = {
  id: string;
  name: string;
  kind: IncomeScheduleKind;
  ruleType: IncomeScheduleRuleType;
  /** Fixed days of month (1-31), or [nth] for business_day (1-23). */
  days: number[];
  /** Months the schedule applies to (1-12); empty = every month. */
  months: number[];
  expectedAmount: number | null;
  personId: string | null;
};

export type IncomeScheduleSlot = {
  scheduleId: string;
  name: string;
  kind: IncomeScheduleKind;
  expectedDate: string;
  expectedAmount: number | null;
  personId: string | null;
};

/** A credit this much above the expected amount is probably two payments in one (férias). */
export const incomeScheduleSplitRatio = 1.4;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function monthDates(year: number, month: number, schedule: IncomeSchedule): string[] {
  if (schedule.months.length && !schedule.months.includes(month)) return [];
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (schedule.ruleType === "business_day") {
    const nth = schedule.days[0] ?? 1;
    let seen = 0;
    for (let day = 1; day <= lastDay; day += 1) {
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      if (weekday === 0 || weekday === 6) continue;
      seen += 1;
      if (seen === nth) return [`${year}-${pad(month)}-${pad(day)}`];
    }
    return [];
  }
  return [...new Set(schedule.days.map((day) => Math.min(day, lastDay)))]
    .sort((a, b) => a - b)
    .map((day) => `${year}-${pad(month)}-${pad(day)}`);
}

/** Expected payment dates of a schedule inside [from, to] (inclusive, YYYY-MM-DD). */
export function incomeScheduleExpectedDates(
  schedule: IncomeSchedule,
  from: string,
  to: string,
): string[] {
  const dates: string[] = [];
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  for (
    let cursor = Date.UTC(fromYear, fromMonth - 1, 1);
    cursor <= Date.UTC(toYear, toMonth - 1, 1);
    cursor = Date.UTC(new Date(cursor).getUTCFullYear(), new Date(cursor).getUTCMonth() + 1, 1)
  ) {
    const date = new Date(cursor);
    for (const expected of monthDates(date.getUTCFullYear(), date.getUTCMonth() + 1, schedule)) {
      if (expected >= from && expected <= to) dates.push(expected);
    }
  }
  return dates;
}

/**
 * Slots a credit on `creditDate` could pay: up to 10 days late, or paid early
 * (férias adianta o pagamento) up to 45 days before the expected date, so the
 * next two paydays are both offered for splitting one bigger credit.
 */
export function incomeScheduleSlots(
  schedules: readonly IncomeSchedule[],
  creditDate: string,
): IncomeScheduleSlot[] {
  const shift = (days: number) => {
    const date = new Date(`${creditDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  return schedules.flatMap((schedule) =>
    incomeScheduleExpectedDates(schedule, shift(-bankSyncToleranceDays), shift(45)).map(
      (expectedDate) => ({
        scheduleId: schedule.id,
        name: schedule.name,
        kind: schedule.kind,
        expectedDate,
        expectedAmount: schedule.expectedAmount,
        personId: schedule.personId,
      }),
    ),
  );
}

const invoicePattern = /fatura|cartao|cartão|credito|crédito/;
const transferPattern = /transfer|pix|caixa|debito automatico|débito automático|apartamento/;
const incomePattern =
  /salario|pagamento|provento|remuneracao|adiantamento|ordenado|vencimento|credito em conta|ted recebida|pix recebido/;
const thirteenthPattern = /13|decimo terceiro|gratificacao natalina/;
const vacationPattern = /ferias|adiantamento/;

/** Credit description says it is the 13º (two parcels at year end). */
export function isThirteenthCredit(description: string) {
  return thirteenthPattern.test(normalize(description));
}

/** Credit description says férias/adiantamento: next payday may not come. */
export function isVacationCredit(description: string) {
  return vacationPattern.test(normalize(description));
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
}

export type BankSyncParticipant = {
  name?: string | null;
  documentNumber?: string | null;
};

export type BankSyncMovement = {
  externalId?: string;
  amount?: number;
  date?: string;
  description: string;
  direction?: BankSyncDirection;
  payer?: BankSyncParticipant | null;
  receiver?: BankSyncParticipant | null;
};

const ownTransferPattern =
  /transferencia entre contas|mesma titularidade|conta propria|transferencia propria|entre contas proprias/;
const transferMovementPattern = /transferencia|pix|ted|doc|transferido|enviado|recebido/;

function nameTokens(value: string | null | undefined) {
  return normalize(value ?? "")
    .split(/[^a-z]+/)
    .filter((token) => token.length >= 2);
}

function samePersonName(a: string | null | undefined, b: string | null | undefined) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  return left.length >= 2 && left.join(" ") === right.join(" ");
}

function sameDocument(a: string | null | undefined, b: string | null | undefined) {
  const left = (a ?? "").replace(/\D/g, "");
  const right = (b ?? "").replace(/\D/g, "");
  // Masked CPFs still carry enough digits to compare alongside the name;
  // a short fragment alone never proves same holder.
  return left.length >= 6 && left === right;
}

/** Name segment after "pix enviado/recebido" style markers, when present. */
function counterpartyNameTokens(description: string) {
  const normalized = normalize(description);
  const marker = normalized.match(
    /(?:transferencia (?:enviada|recebida)(?: pelo pix)?|pix (?:enviado|recebido)|ted (?:enviada|recebida)|transferencia|pix|ted)\b[:\- ]*(.*)$/,
  );
  const segment = marker?.[1] ?? "";
  return nameTokens(segment).filter(
    (token) => !["para", "de", "do", "da", "pelo", "pela", "via", "conta", "banco"].includes(token),
  );
}

function ownerNameMatches(tokens: string[], ownerNames: readonly string[]) {
  return ownerNames.some((owner) => {
    const ownerTokens = nameTokens(owner).filter((token) => token.length >= 3);
    if (!ownerTokens.length) return false;
    // Owner tokens must appear as a contiguous name at the start of the
    // counterparty segment ("Pix enviado João Silva"), so a
    // payment to someone else that merely mentions the owner later in the
    // description is not treated as own-account.
    return ownerTokens.every((token, index) => tokens[index] === token);
  });
}

/**
 * Transfer between the user's own accounts: money only changed pockets, so it
 * is neutral — it must never settle an expense/income lançamento and never
 * teach a learned link (the generic "Pix enviado <próprio nome>" description
 * serves a different purpose every time). Detected by payer == receiver in
 * the Pluggy payment data, by explicit same-holder wording, or by the
 * counterparty in the description being one of the account owners.
 */
export function isOwnBankTransfer(
  movement: BankSyncMovement,
  ownerNames: readonly string[] = [],
): boolean {
  const description = normalize(movement.description);
  if (ownTransferPattern.test(description)) return true;
  const { payer, receiver } = movement;
  if (payer && receiver) {
    if (samePersonName(payer.name, receiver.name)) return true;
    if (
      sameDocument(payer.documentNumber, receiver.documentNumber) &&
      (samePersonName(payer.name, receiver.name) || !payer.name || !receiver.name)
    )
      return true;
  }
  if (!transferMovementPattern.test(description)) return false;
  const counterparty = movement.direction === "credit" ? payer?.name : receiver?.name;
  if (counterparty && ownerNameMatches(nameTokens(counterparty), ownerNames)) return true;
  return ownerNameMatches(counterpartyNameTokens(movement.description), ownerNames);
}

/**
 * External ids of neutral own-account movements in a statement reading:
 * each own transfer, plus the matching opposite leg when both accounts are
 * connected (same amount, within two days, both transfer-like and sharing
 * the holder name or cross-matching payer/receiver), so the credit leg does
 * not settle an income and the debit leg does not settle an expense.
 */
export function neutralOwnTransferIds(
  movements: readonly (BankSyncMovement & { externalId: string; amount: number; date: string })[],
  ownerNames: readonly string[] = [],
): Set<string> {
  const neutral = new Set<string>();
  for (const movement of movements) {
    if (isOwnBankTransfer(movement, ownerNames)) neutral.add(movement.externalId);
  }
  for (const debit of movements) {
    if (debit.direction === "credit") continue;
    for (const credit of movements) {
      if (credit.direction !== "credit") continue;
      if (Math.abs(debit.amount - credit.amount) >= 0.005) continue;
      if (dayDistance(debit.date, credit.date) > 2) continue;
      if (
        !transferMovementPattern.test(normalize(debit.description)) ||
        !transferMovementPattern.test(normalize(credit.description))
      )
        continue;
      const crossMatch =
        (samePersonName(debit.payer?.name, credit.payer?.name) &&
          samePersonName(debit.receiver?.name, credit.receiver?.name)) ||
        sameDocument(debit.payer?.documentNumber, credit.payer?.documentNumber);
      const debitTokens = counterpartyNameTokens(debit.description);
      const creditTokens = counterpartyNameTokens(credit.description);
      const sharedName = debitTokens.some(
        (token) => token.length >= 3 && creditTokens.includes(token),
      );
      if (crossMatch || sharedName) {
        neutral.add(debit.externalId);
        neutral.add(credit.externalId);
      }
    }
  }
  return neutral;
}

/** Stable key for learning: the meaningful words of a bank description, numbers removed. */
export function bankSyncDescriptionKey(description: string) {
  return normalize(description)
    .replace(/[0-9]+/g, " ")
    .split(/[^a-z]+/)
    .filter((token) => token.length >= 3)
    .slice(0, 6)
    .join(" ");
}

function dayDistance(a: string, b: string) {
  return Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000));
}

/**
 * Distance to the bank movement. An entry already baixado in the app has an
 * authoritative settlement date, so only that counts (the November Conta de luz
 * baixado on 07/11 must not look 8 days from a 28/11 debit just because its
 * due date was 20/11). Otherwise the due/purchase date is the reference.
 */
function candidateDistance(candidate: BankSyncMatchCandidate, date: string) {
  if (candidate.alreadySettled && candidate.settledDate)
    return dayDistance(candidate.settledDate, date);
  return dayDistance(candidate.dueDate ?? candidate.purchaseDate, date);
}

/** Signed distance: positive when the bank movement is before the reference date. */
function candidateDaysEarly(candidate: BankSyncMatchCandidate, date: string) {
  const reference =
    candidate.alreadySettled && candidate.settledDate
      ? candidate.settledDate
      : (candidate.dueDate ?? candidate.purchaseDate);
  return Math.round((Date.parse(reference) - Date.parse(date)) / 86_400_000);
}

function inWindowCandidates<T extends BankSyncMatchCandidate>(
  pool: readonly T[],
  date: string,
  earlyToleranceDays: number,
) {
  return pool.filter((candidate) => {
    const daysEarly = candidateDaysEarly(candidate, date);
    return daysEarly <= earlyToleranceDays && daysEarly >= -bankSyncToleranceDays;
  });
}

export function decideBankSyncMatch<T extends BankSyncMatchCandidate>(
  target: { amount: number; date: string; description: string; direction?: BankSyncDirection },
  candidates: readonly T[],
  learnedTargetName?: string | null,
): BankSyncDecision<T> {
  const direction = target.direction ?? "debit";
  const pool = candidates.filter((candidate) =>
    direction === "credit" ? candidate.kind === "income" : candidate.kind !== "income",
  );
  const primary = decideInWindow(target, pool, learnedTargetName, bankSyncToleranceDays);
  if (primary.status !== "none") return primary;
  // Nothing close: the bill may have been paid weeks before its due date.
  return decideInWindow(target, pool, learnedTargetName, bankSyncEarlyToleranceDays);
}

function decideInWindow<T extends BankSyncMatchCandidate>(
  target: { amount: number; date: string; description: string; direction?: BankSyncDirection },
  pool: readonly T[],
  learnedTargetName: string | null | undefined,
  earlyToleranceDays: number,
): BankSyncDecision<T> {
  const description = normalize(target.description);
  const direction = target.direction ?? "debit";
  const inWindow = inWindowCandidates(pool, target.date, earlyToleranceDays);
  const exact = inWindow.filter(
    (candidate) => Math.abs(Math.abs(candidate.amount) - target.amount) < 0.005,
  );
  const approximate = inWindow.filter((candidate) => {
    const expected = Math.abs(candidate.amount);
    const tolerance = Math.max(
      bankSyncApproximateToleranceFloor,
      expected * bankSyncApproximateToleranceRatio,
    );
    return Math.abs(expected - target.amount) <= tolerance;
  });
  const bySimilarity = (list: T[]) =>
    [...list].sort(
      (a, b) =>
        getDescriptionSimilarity(target.description, b.name) -
          getDescriptionSimilarity(target.description, a.name) ||
        candidateDistance(a, target.date) - candidateDistance(b, target.date),
    );

  // Learned link: this description was confirmed for that lançamento before.
  // It only settles alone when the amount is plausible for that lançamento:
  // a generic "Transferência enviada pelo Pix <próprio nome>" learned once
  // must not auto-settle Vivo (expected R$ 38) with a R$ 70 Pix to himself.
  // Variable bills identified in the description (Conta de luz) may swing more;
  // placeholder/invoice amounts are dynamic by design. Otherwise the
  // learned entry is offered for confirmation instead of guessed.
  if (learnedTargetName) {
    const learned = inWindow.filter(
      (candidate) => normalize(candidate.name) === normalize(learnedTargetName),
    );
    if (learned.length === 1) {
      const [only] = learned;
      const expected = Math.abs(only.amount);
      const plausible =
        direction === "credit" ||
        expected <= 1 ||
        only.kind === "invoice" ||
        Math.abs(expected - target.amount) <= expected * bankSyncApproximateToleranceRatio ||
        (getDescriptionSimilarity(target.description, only.name) > 0 &&
          Math.abs(expected - target.amount) <= expected * 0.6);
      if (plausible) return decision("single", true, only, learned, "learned");
      return decision("multiple", false, null, learned, "ambiguous");
    }
    if (learned.length > 1) return decision("multiple", false, null, learned, "ambiguous");
  }

  // Income (salário em dias fixos em um banco, outro banco da parceira): amount is
  // approximate and may be a placeholder (0/0,01/1) in the lançamento, so a
  // single open income in the window with a salary-like description settles
  // with the real amount; more than one asks the user to confirm the link.
  if (direction === "credit") {
    const supported = inWindow.filter(
      (candidate) =>
        getDescriptionSimilarity(target.description, candidate.name) > 0 ||
        incomePattern.test(description),
    );
    const list = supported.length ? supported : inWindow;
    if (list.length === 1 && supported.length === 1)
      return decision("single", true, list[0], list, "income");
    if (list.length) return decision("multiple", false, null, bySimilarity(list), "ambiguous");
    return decision("none", false, null, [], "none");
  }

  // Placeholder amount (cartão/outras contas lançados com 0, 0,01 ou 1 real):
  // the real amount comes from the bank; description must identify it.
  const placeholders = inWindow.filter(
    (candidate) =>
      Math.abs(candidate.amount) <= 1 &&
      (getDescriptionSimilarity(target.description, candidate.name) > 0 ||
        (candidate.kind === "invoice" && invoicePattern.test(description))),
  );
  if (placeholders.length === 1)
    return decision("single", true, placeholders[0], placeholders, "approximate");
  if (placeholders.length > 1)
    return decision("multiple", false, null, bySimilarity(placeholders), "ambiguous");

  // Card invoice: amount is dynamic, description identifies it.
  if (invoicePattern.test(description)) {
    const invoices = inWindow.filter(
      (candidate) =>
        candidate.kind === "invoice" ||
        invoicePattern.test(normalize(candidate.name)) ||
        getDescriptionSimilarity(target.description, candidate.name) > 0,
    );
    const invoiceOnly = invoices.filter((candidate) => candidate.kind === "invoice");
    const pool = invoiceOnly.length ? invoiceOnly : invoices;
    if (pool.length === 1) return decision("single", true, pool[0], pool, "invoice");
    if (pool.length > 1) return decision("multiple", false, null, bySimilarity(pool), "ambiguous");
  }

  // Identified transfer (e.g. apartamento, débito automático para outra conta).
  if (transferPattern.test(description)) {
    const transfers = exact.filter((candidate) => candidate.kind === "transfer");
    if (transfers.length === 1)
      return decision("single", true, transfers[0], transfers, "transfer");
    if (transfers.length > 1)
      return decision("multiple", false, null, bySimilarity(transfers), "ambiguous");
  }

  if (exact.length === 1) {
    const [only] = exact;
    const clear =
      getDescriptionSimilarity(target.description, only.name) > 0 ||
      candidateDistance(only, target.date) <= 3 ||
      // Already baixado on the exact day the bank debit happened (e.g. Vivo 38).
      (only.alreadySettled === true && only.settledDate === target.date);
    return decision("single", clear, clear ? only : null, exact, clear ? "exact" : "ambiguous");
  }
  if (exact.length > 1) {
    const ranked = bySimilarity(exact);
    const [best, runnerUp] = ranked;
    const bestSimilarity = getDescriptionSimilarity(target.description, best.name);
    if (
      bestSimilarity > 0 &&
      bestSimilarity > getDescriptionSimilarity(target.description, runnerUp.name)
    )
      return decision("single", true, best, ranked, "exact");
    return decision("multiple", false, null, ranked, "ambiguous");
  }

  // Approximate amount (Conta de luz e afins): needs description support to settle alone.
  const supported = approximate.filter(
    (candidate) => getDescriptionSimilarity(target.description, candidate.name) > 0,
  );
  if (supported.length === 1)
    return decision("single", true, supported[0], supported, "approximate");
  if (supported.length > 1)
    return decision("multiple", false, null, bySimilarity(supported), "ambiguous");
  if (approximate.length)
    return decision("multiple", false, null, bySimilarity(approximate), "ambiguous");
  return decision("none", false, null, [], "none");
}

function decision<T extends BankSyncMatchCandidate>(
  status: BankSyncDecision<T>["status"],
  automatic: boolean,
  suggested: T | undefined | null,
  candidates: T[],
  reason: BankSyncDecision<T>["reason"],
): BankSyncDecision<T> {
  return { status, automatic, suggested: suggested ?? null, candidates, reason };
}
