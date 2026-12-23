import { getDescriptionSimilarity } from "./reconciliation";

export const bankSyncProviders = ["pluggy"] as const;
export const bankSyncMatchStatuses = ["pending", "auto", "confirmed", "ignored"] as const;
export type BankSyncMatchStatus = (typeof bankSyncMatchStatuses)[number];
/**
 * Whether transfers between the holder's own accounts wait for confirmation
 * ("show") or are neutralized without asking ("hide"). No saved choice yet
 * (null) means: ask on the first appearance instead of deciding silently.
 */
export const ownTransfersVisibilities = ["hide", "show"] as const;
export type OwnTransfersVisibility = (typeof ownTransfersVisibilities)[number];
export const bankSyncToleranceDays = 10;
/**
 * Bills are often paid as soon as the boleto arrives, weeks before the due
 * date (a utility bill due on the 20th, paid on the 28th of the previous month
 * = 22 days early). Early payments get a wider window, used only when nothing
 * matches inside the normal tolerance, so a neighbouring month's entry of
 * the same bill never steals the match.
 */
export const bankSyncEarlyToleranceDays = 31;
export const bankSyncLookbackDays = 45;
/** Approximate bills may differ from the configured amount by this much. */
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
  /** Sum already paid toward this entry, when the bank amount is known. */
  settledAmount?: number | null;
  /**
   * Account/card/institution names behind this entry. A bill payment whose
   * description only names the institution ("Pagamento de fatura (Banco
   * Alfa)") is identified by these when the entry name itself is a person
   * ("Cartão Maria"), which otherwise leaves two cards ambiguous forever.
   */
  identityNames?: string[];
  /** Responsible person of the entry, when known. */
  personId?: string | null;
  personName?: string | null;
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
 * the nth business day of the month. Thirteenth salary is the same
 * schedule restricted to its parcel months.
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

/** A credit this much above the expected amount is probably two payments in one. */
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
 * (vacation pay is advanced) up to 45 days before the expected date, so the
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
const cardBillPaymentPattern =
  /(pagamento|pagto|pago|adiantamento|antecipacao|antecipação)[^a-z0-9]{0,24}(de )?(fatura|cartao|cartão)|fatura[^a-z0-9]{0,24}(paga|pagamento)|pagamento[^a-z0-9]{0,24}cartao de credito/;

/**
 * Explicit credit-card bill payment in a bank statement. It is not a new
 * expense: the card lançamento already represents the bill, and a payment
 * may be partial or an advance toward the still-open bill. The credit leg
 * on the receiving account is likewise neutral, never income.
 */
export function isCardBillPayment(description: string) {
  return cardBillPaymentPattern.test(normalize(description));
}
const transferPattern = /transfer|pix|caixa|debito automatico|débito automático|apartamento/;
const payrollPattern =
  /salario|salarial|\bsal\b|provento|remuneracao|ordenado|vencimento|folha de pagamento|adiantamento|ferias/;
const incomePattern =
  /salario|salarial|\bsal\b|pagamento|provento|remuneracao|adiantamento|ordenado|vencimento|credito em conta|ted recebida|pix recebido/;
const thirteenthPattern = /13|decimo terceiro|gratificacao natalina/;
const vacationPattern = /ferias/;
const salaryAdvancePattern = /adiantamento|\bvale\b/;

export type BankPayrollCreditType = "salary" | "advance" | "vacation" | "payroll";

/**
 * Payroll credit, including the abbreviations banks use in statements
 * (for example, a TED whose description only carries "SAL"). A monthly
 * salary advance is payroll too; it is not vacation pay just because the
 * statement says "adiantamento".
 */
export function isPayrollCredit(description: string) {
  return payrollPattern.test(normalize(description));
}

/** Credit description says it is the 13º (two parcels at year end). */
export function isThirteenthCredit(description: string) {
  return thirteenthPattern.test(normalize(description));
}

/** Credit description says vacation pay (not a monthly salary advance). */
export function isVacationCredit(description: string) {
  return vacationPattern.test(normalize(description));
}

/**
 * Which payroll payment a credit description names, when it says so.
 * Salary and salary advance stay separate types even when both come from
 * the same employer on nearby days; a bare payroll abbreviation is only
 * "payroll" and needs the expected payday/amount to disambiguate.
 */
export function bankPayrollCreditType(description: string): BankPayrollCreditType | null {
  const text = normalize(description);
  if (vacationPattern.test(text)) return "vacation";
  if (salaryAdvancePattern.test(text)) return "advance";
  if (/salario|provento|remuneracao|ordenado|vencimento|folha de pagamento/.test(text))
    return "salary";
  if (payrollPattern.test(text)) return "payroll";
  return null;
}

function normalize(value: unknown) {
  // Provider payloads are not typed at runtime: a document number can arrive
  // as a JSON number, and calling .replace on it crashed the whole sync.
  const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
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
  /** Holder of the connected account the movement came from, when known. */
  accountOwner?: string | null;
};

const ownTransferPattern =
  /transferencia entre contas|mesma titularidade|conta propria|transferencia propria|entre contas proprias/;
const transferMovementPattern = /transferencia|pix|ted|doc|transferido|enviado|recebido/;

function nameTokens(value: unknown) {
  return normalize(value)
    .split(/[^a-z]+/)
    .filter((token) => token.length >= 2);
}

function samePersonName(a: unknown, b: unknown) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  return left.length >= 2 && left.join(" ") === right.join(" ");
}

function sameDocument(a: unknown, b: unknown) {
  const left = normalize(a).replace(/\D/g, "");
  const right = normalize(b).replace(/\D/g, "");
  // Masked CPFs still carry enough digits to compare alongside the name;
  // a short fragment alone never proves same holder.
  return left.length >= 6 && left === right;
}

const genericTransferTokens = new Set([
  "pix",
  "transferencia",
  "ted",
  "doc",
  "enviada",
  "enviado",
  "recebida",
  "recebido",
  "para",
  "de",
  "do",
  "da",
  "pelo",
  "pela",
  "via",
  "conta",
  "banco",
  "des",
  "fav",
  "destinatario",
  "remetente",
  "titular",
  "mesma",
  "titularidade",
  "propria",
  "proprio",
]);

/** Name segment after "pix enviado/recebido" style markers, when present. */
function counterpartyNameTokens(description: string) {
  const normalized = normalize(description);
  const marker = normalized.match(
    /(?:transferencia (?:enviada|recebida)(?: pelo pix)?|pix (?:enviado|recebido)|ted (?:enviada|recebida)|transferencia|pix|ted|doc)\b[:\- ]*(.*)$/,
  );
  const segment = marker?.[1] ?? "";
  const tokens = nameTokens(segment);
  // Institutions word the same transfer many ways ("transferencia pix
  // enviada - <nome>", "pix des: <nome>"): drop the generic wording that
  // precedes the counterparty name instead of requiring one exact format.
  while (tokens.length && genericTransferTokens.has(tokens[0])) tokens.shift();
  return tokens;
}

function ownerNameMatches(tokens: string[], ownerNames: readonly string[]) {
  return ownerNames.some((owner) => {
    const ownerTokens = nameTokens(owner).filter((token) => token.length >= 3);
    if (!ownerTokens.length) return false;
    // Owner tokens must appear as a contiguous name at the start of the
    // counterparty segment ("Pix enviado João Silva"), so a
    // payment to someone else that merely mentions the owner later in the
    // description is not treated as own-account.
    if (ownerTokens.every((token, index) => tokens[index] === token)) return true;
    // Statement names abbreviate middle names ("Joao S Silva" for a holder
    // registered with a middle name): first + last name at the start of the
    // counterparty segment is still the same holder.
    return (
      ownerTokens.length >= 2 &&
      tokens[0] === ownerTokens[0] &&
      tokens.slice(1, 4).includes(ownerTokens[ownerTokens.length - 1])
    );
  });
}

/**
 * Transfer between the user's own accounts: money only changed pockets, so it
 * is neutral — it must never settle an expense/income lançamento and never
 * teach a learned link. Detected by payer == receiver in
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
  // The connected account holder is the strongest same-holder signal: a
  // transfer whose counterparty is that holder only changed pockets, even
  // when no person with that name is registered in the app.
  const holders = movement.accountOwner ? [...ownerNames, movement.accountOwner] : ownerNames;
  const counterparty = movement.direction === "credit" ? payer?.name : receiver?.name;
  if (counterparty && ownerNameMatches(nameTokens(counterparty), holders)) return true;
  return ownerNameMatches(counterpartyNameTokens(movement.description), holders);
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

/**
 * Generic bank-operation wording that says how the money moved, never where
 * it went. The same establishment shows up as "Compra no débito - LOJA X"
 * in one bank, "COMPRA CARTAO DEBITO LOJA X CIDADE" in another and "Pix
 * enviado - LOJA X LTDA" in a third; keeping those tokens in the learning
 * key made each wording a different establishment, so naming one pending
 * movement never resolved the equal one next to it.
 */
const genericDescriptionTokens = new Set([
  "compra",
  "compras",
  "cartao",
  "debito",
  "credito",
  "visa",
  "mastercard",
  "elo",
  "amex",
  "hipercard",
  "pix",
  "enviado",
  "enviada",
  "recebido",
  "recebida",
  "transferencia",
  "transferido",
  "transferida",
  "pagamento",
  "pagto",
  "boleto",
  "ted",
  "doc",
  "docto",
  "documento",
  "deb",
  "automatico",
  "automatica",
  "agendado",
  "agendada",
  "para",
  "pelo",
  "pela",
  "banco",
  "conta",
  "corrente",
  "ltda",
  "eireli",
  "epp",
  "mei",
]);

/**
 * Document suffix some institutions append to every purchase
 * ("... - DOCTO: 123456", "... DOC 789", "... DOCUMENTO: 42"): the number
 * changes per movement, so it is stripped before comparing. Only the
 * labelled document number goes — a digit glued to the establishment name
 * ("ATACADO EXEMPLO3") is part of the name and stays, otherwise two
 * branches differing only by that digit would merge into one.
 */
const documentSuffixPattern =
  /\b(?:docto|documento|doc)\b\.?\s*(?:n[ºo.]?\s*)?[:#-]?\s*\d[\d.\-/]*/g;

function descriptionTokens(description: string) {
  return normalize(description)
    .replace(documentSuffixPattern, " ")
    .split(/[^a-z0-9]+/)
    .filter((token) => {
      if (!token) return false;
      // Isolated numbers are document/authorization/branch counters that
      // change per movement, except a short one that can be part of the
      // name itself ("LOJA 24 HORAS").
      if (/^\d+$/.test(token)) return token.length <= 2;
      return token.length >= 3 || /\d/.test(token);
    })
    .map((token) =>
      /^[a-z]+$/.test(token) && token.length >= 5 && token.endsWith("s") && !token.endsWith("ss")
        ? token.slice(0, -1)
        : token,
    );
}

function establishmentTokens(description: string) {
  const tokens = descriptionTokens(description);
  const meaningful = tokens.filter((token) => !genericDescriptionTokens.has(token));
  // A description made only of operation wording ("PIX ENVIADO") has no
  // establishment to learn; keep the original tokens instead of an empty
  // key that would match every other generic movement.
  return (meaningful.length ? meaningful : tokens).slice(0, 6);
}

/** Stable key for learning: the establishment words of a bank description. */
export function bankSyncDescriptionKey(description: string) {
  return establishmentTokens(description).join(" ");
}

/**
 * Whether two description keys name the same establishment. Keys stored by
 * older versions still carry the operation wording, so both sides are
 * reduced again before comparing. Trailing branch/city tokens one bank
 * appends and the other does not still match when the shorter key is a
 * prefix of the longer one with at least two words — a single generic word
 * ("mercado") never claims every establishment containing it.
 */
function establishmentTokenMatches(a: string, b: string) {
  if (a === b) return true;
  // Keys stored by older versions had every digit stripped, so the
  // establishment digit is missing on that side only ("exemplo" for
  // "exemplo3"). When both sides carry a digit and they differ, the
  // branches are different establishments and never match.
  const baseA = a.replace(/\d+$/, "");
  const baseB = b.replace(/\d+$/, "");
  if (!baseA || baseA !== baseB) return false;
  return baseA === a || baseB === b;
}

export function bankDescriptionKeysMatch(a: string, b: string) {
  let left = establishmentTokens(a);
  let right = establishmentTokens(b);
  if (!left.length || !right.length) return false;
  // Older keys also dropped isolated numbers entirely; when only one side
  // carries one ("loja 24 hora" vs legacy "loja hora"), it cannot decide.
  const isolatedNumber = (tokens: string[]) => tokens.some((token) => /^\d+$/.test(token));
  if (isolatedNumber(left) !== isolatedNumber(right)) {
    left = left.filter((token) => !/^\d+$/.test(token));
    right = right.filter((token) => !/^\d+$/.test(token));
  }
  if (!left.length || !right.length) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  if (shorter.length < 2 && shorter.length !== longer.length) return false;
  return shorter.every((token, index) => establishmentTokenMatches(token, longer[index]));
}

/** Whether two statement descriptions name the same establishment. */
export function sameBankDescription(a: string, b: string) {
  return bankDescriptionKeysMatch(bankSyncDescriptionKey(a), bankSyncDescriptionKey(b));
}

const receiptCodeTokens = new Set([
  "cod",
  "codigo",
  "ref",
  "referencia",
  "nsu",
  "autorizacao",
  "autenticacao",
  "id",
  "numero",
  "num",
]);

function receiptTokens(description: string) {
  return normalize(description)
    .replace(documentSuffixPattern, " ")
    .split(/[^a-z0-9]+/)
    .map((token) => token.replace(/\d+/g, ""))
    .filter(
      (token) =>
        token.length >= 3 && !genericDescriptionTokens.has(token) && !receiptCodeTokens.has(token),
    )
    .map((token) =>
      token.length >= 5 && token.endsWith("s") && !token.endsWith("ss")
        ? token.slice(0, -1)
        : token,
    )
    .slice(0, 8);
}

/**
 * Learned key for a named receipt: sender/counterparty plus the meaningful
 * statement text, with every number ignored (document, authorization and
 * other codes change per movement, including a short number or digits glued
 * to a word). Operation wording goes, but the payment type stays, so salary
 * and salary advance from the same employer never share a key. An empty key
 * means the description carried no sender/text to learn from.
 */
export function bankReceiptDescriptionKey(description: string) {
  return receiptTokens(description).join(" ");
}

/** Normalized sender name for identity matching; numbers never count. */
export function bankSenderNameKey(name: string | null | undefined) {
  if (!name) return "";
  return normalize(name)
    .split(/[^a-z0-9]+/)
    .map((token) => token.replace(/\d+/g, ""))
    .filter((token) => token.length >= 2)
    .join(" ");
}

/**
 * Whether two receipt descriptions carry the same sender and text. One bank
 * may append a city/branch tail or omit a middle name, so a token subset of
 * at least two words matches; a different sender or a different payment
 * type (salary vs advance) does not.
 */
export function sameBankReceiptDescription(a: string, b: string) {
  const left = receiptTokens(a);
  const right = receiptTokens(b);
  if (!left.length || !right.length) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  if (shorter.length < 2) return shorter.length === longer.length && shorter[0] === longer[0];
  const longerSet = new Set(longer);
  return shorter.every((token) => longerSet.has(token));
}

function receiptCycleDateMatches(priorDate: string, nextDate: string) {
  const interval = Math.abs(
    Math.round((Date.parse(nextDate) - Date.parse(priorDate)) / 86_400_000),
  );
  const dayDifference = Math.abs(Number(nextDate.slice(8, 10)) - Number(priorDate.slice(8, 10)));
  return (
    (interval >= 18 && interval <= 45 && dayDifference <= 7) || (interval >= 5 && interval <= 10)
  );
}

/**
 * Supporting evidence for a named receipt whose sender and text already
 * match: the exact amount always counts; a similar amount (small absolute
 * or percentage variation) counts when the date also lands in the next
 * cycle on a nearby day. A very different amount, or a similar amount on a
 * far-off day, is a different Pix from the same sender and must wait.
 */
export function namedReceiptEvidenceMatches(
  prior: { amount: number; date: string },
  next: { amount: number; date: string },
) {
  const difference = Math.abs(Math.abs(next.amount) - Math.abs(prior.amount));
  if (difference < 0.005) return true;
  const similar = difference <= Math.max(5, Math.abs(prior.amount) * 0.15);
  return similar && receiptCycleDateMatches(prior.date, next.date);
}

/**
 * Payroll evidence when the type (salary vs advance) and sender/text
 * already match: discounts make the net amount vary more than a shared
 * subscription, so the amount tolerance is wider, but the date must still
 * land in the next cycle on a nearby day.
 */
export function bankPayrollEvidenceMatches(
  prior: { amount: number; date: string },
  next: { amount: number; date: string },
) {
  const difference = Math.abs(Math.abs(next.amount) - Math.abs(prior.amount));
  const similar = difference <= Math.max(50, Math.abs(prior.amount) * 0.35);
  return similar && receiptCycleDateMatches(prior.date, next.date);
}

export type BankEntryNameSuggestion = {
  name: string;
  /** Existing category/subcategory names that fit, most specific first. */
  categoryNames: string[];
  /** Existing parent category names that fit when no specific one exists. */
  parentCategoryNames: string[];
};

/**
 * Self-explanatory establishment types a statement description may carry in
 * plain words ("PANIFICADORA EXEMPLO" is a padaria). Only the explicit type
 * word counts: a proper name alone never suggests anything, and ambiguous
 * words need their qualifier ("posto" only with combustível/gasolina,
 * "mercado" never in "mercado livre"). The earliest explicit word in the
 * description wins, so a combined business is named by what it calls itself
 * first.
 */
const bankEntryNameSuggestions: Array<BankEntryNameSuggestion & { phrases: string[][] }> = [
  {
    name: "Padaria",
    phrases: [["panificadora"], ["padaria"], ["confeitaria"]],
    categoryNames: ["Padaria"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Mercado",
    phrases: [["supermercado"], ["hipermercado"], ["mercado"]],
    categoryNames: ["Mercado"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Farmácia",
    phrases: [["farmacia"], ["drogaria"]],
    categoryNames: ["Farmácia"],
    parentCategoryNames: ["Saúde"],
  },
  {
    name: "Posto",
    phrases: [
      ["autoposto"],
      ["posto", "combustivel"],
      ["posto", "de", "combustivel"],
      ["posto", "gasolina"],
    ],
    categoryNames: ["Posto", "Combustível"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Restaurante",
    phrases: [["restaurante"]],
    categoryNames: ["Restaurante", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Lanchonete",
    phrases: [["lanchonete"]],
    categoryNames: ["Lanchonete", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Pizzaria",
    phrases: [["pizzaria"]],
    categoryNames: ["Pizzaria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Churrascaria",
    phrases: [["churrascaria"]],
    categoryNames: ["Churrascaria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Cafeteria",
    phrases: [["cafeteria"]],
    categoryNames: ["Cafeteria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Sorveteria",
    phrases: [["sorveteria"]],
    categoryNames: ["Sorveteria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Açougue",
    phrases: [["acougue"]],
    categoryNames: ["Açougue", "Mercado"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Pet shop",
    phrases: [["pet", "shop"], ["petshop"]],
    categoryNames: ["Pet shop"],
    parentCategoryNames: ["Pets"],
  },
  {
    name: "Academia",
    phrases: [["academia"]],
    categoryNames: ["Academia"],
    parentCategoryNames: ["Saúde", "Lazer"],
  },
  {
    name: "Estacionamento",
    phrases: [["estacionamento"]],
    categoryNames: ["Estacionamento"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Pedágio",
    phrases: [["pedagio"]],
    categoryNames: ["Pedágio"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Barbearia",
    phrases: [["barbearia"]],
    categoryNames: ["Barbearia", "Beleza"],
    parentCategoryNames: ["Saúde", "Lazer"],
  },
  {
    name: "Lavanderia",
    phrases: [["lavanderia"]],
    categoryNames: ["Lavanderia"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Oficina",
    phrases: [["oficina"], ["borracharia"]],
    categoryNames: ["Oficina"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Papelaria",
    phrases: [["papelaria"]],
    categoryNames: ["Papelaria"],
    parentCategoryNames: ["Educação", "Compras"],
  },
  {
    name: "Livraria",
    phrases: [["livraria"]],
    categoryNames: ["Livraria"],
    parentCategoryNames: ["Educação", "Lazer"],
  },
  {
    name: "Floricultura",
    phrases: [["floricultura"]],
    categoryNames: ["Floricultura"],
    parentCategoryNames: ["Presentes", "Compras"],
  },
  {
    name: "Hotel",
    phrases: [["hotel"], ["pousada"]],
    categoryNames: ["Hotel", "Hospedagem"],
    parentCategoryNames: ["Viagem"],
  },
  // Broader explicit establishment/service types. Every entry still needs
  // the type word itself in the description; nothing is inferred from a
  // proper name, a brand or a generic word like "loja".
  {
    name: "Mercearia",
    phrases: [["mercearia"], ["hortifruti"], ["sacolao"], ["feira", "livre"]],
    categoryNames: ["Mercearia", "Mercado"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Peixaria",
    phrases: [["peixaria"]],
    categoryNames: ["Peixaria", "Mercado"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Hamburgueria",
    phrases: [["hamburgueria"]],
    categoryNames: ["Hamburgueria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Pastelaria",
    phrases: [["pastelaria"], ["esfiharia"]],
    categoryNames: ["Pastelaria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Doceria",
    phrases: [["doceria"], ["bomboniere"]],
    categoryNames: ["Doceria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Bar",
    phrases: [["bar"], ["boteco"], ["cervejaria"], ["adega"]],
    categoryNames: ["Bar", "Restaurantes"],
    parentCategoryNames: ["Lazer", "Alimentação"],
  },
  {
    name: "Clínica",
    phrases: [["clinica"], ["hospital"], ["laboratorio"], ["fisioterapia"]],
    categoryNames: ["Clínica"],
    parentCategoryNames: ["Saúde"],
  },
  {
    name: "Dentista",
    phrases: [["dentista"], ["odontologia"], ["odontologica"], ["odontologico"]],
    categoryNames: ["Dentista"],
    parentCategoryNames: ["Saúde"],
  },
  {
    name: "Veterinário",
    phrases: [["veterinaria"], ["veterinario"]],
    categoryNames: ["Veterinário"],
    parentCategoryNames: ["Pets", "Saúde"],
  },
  {
    name: "Ótica",
    phrases: [["otica"]],
    categoryNames: ["Ótica"],
    parentCategoryNames: ["Saúde", "Compras"],
  },
  {
    name: "Plano de saúde",
    phrases: [["plano", "de", "saude"]],
    categoryNames: ["Plano de saúde"],
    parentCategoryNames: ["Saúde"],
  },
  {
    name: "Autopeças",
    phrases: [["autopeca"], ["autopecas"], ["motopeca"], ["motopecas"]],
    categoryNames: ["Autopeças"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Lava car",
    phrases: [
      ["lava", "car"],
      ["lavagem", "automotiva"],
      ["estetica", "automotiva"],
    ],
    categoryNames: ["Lava car"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Concessionária",
    phrases: [["concessionaria"]],
    categoryNames: ["Concessionária"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Locadora",
    phrases: [
      ["locadora", "de", "veiculo"],
      ["locadora", "de", "carro"],
      ["aluguel", "de", "carro"],
    ],
    categoryNames: ["Locadora"],
    parentCategoryNames: ["Transporte", "Viagem"],
  },
  {
    name: "Bicicletaria",
    phrases: [["bicicletaria"]],
    categoryNames: ["Bicicletaria"],
    parentCategoryNames: ["Transporte", "Lazer"],
  },
  {
    name: "Imobiliária",
    phrases: [["imobiliaria"]],
    categoryNames: ["Imobiliária", "Aluguel"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Condomínio",
    phrases: [["condominio"]],
    categoryNames: ["Condomínio"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Materiais de construção",
    phrases: [
      ["materiais", "de", "construcao"],
      ["material", "de", "construcao"],
      ["ferragem"],
      ["ferragens"],
    ],
    categoryNames: ["Materiais de construção"],
    parentCategoryNames: ["Moradia", "Compras"],
  },
  {
    name: "Vidraçaria",
    phrases: [["vidracaria"], ["marcenaria"], ["serralheria"]],
    categoryNames: ["Vidraçaria"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Vestuário",
    phrases: [["vestuario"], ["calcado"], ["sapataria"], ["confeccao"], ["confeccoes"]],
    categoryNames: ["Vestuário"],
    parentCategoryNames: ["Compras"],
  },
  {
    name: "Joalheria",
    phrases: [["joalheria"], ["relojoaria"]],
    categoryNames: ["Joalheria"],
    parentCategoryNames: ["Compras", "Presentes"],
  },
  {
    name: "Perfumaria",
    phrases: [["perfumaria"], ["cosmetico"], ["cosmeticos"]],
    categoryNames: ["Perfumaria"],
    parentCategoryNames: ["Compras", "Saúde"],
  },
  {
    name: "Brinquedos",
    phrases: [["brinquedo"], ["brinquedos"]],
    categoryNames: ["Brinquedos"],
    parentCategoryNames: ["Compras", "Presentes"],
  },
  {
    name: "Informática",
    phrases: [["informatica"], ["eletronico"], ["eletronicos"], ["celular"], ["celulares"]],
    categoryNames: ["Informática"],
    parentCategoryNames: ["Compras"],
  },
  {
    name: "Móveis",
    phrases: [["movel"], ["moveleira"], ["eletrodomestico"], ["eletrodomesticos"]],
    categoryNames: ["Móveis"],
    parentCategoryNames: ["Moradia", "Compras"],
  },
  {
    name: "Escola",
    phrases: [["escola"], ["colegio"]],
    categoryNames: ["Escola"],
    parentCategoryNames: ["Educação"],
  },
  {
    name: "Faculdade",
    phrases: [["faculdade"], ["universidade"]],
    categoryNames: ["Faculdade"],
    parentCategoryNames: ["Educação"],
  },
  {
    name: "Idiomas",
    phrases: [["idioma"], ["idiomas"]],
    categoryNames: ["Idiomas"],
    parentCategoryNames: ["Educação"],
  },
  {
    name: "Pilates",
    phrases: [["pilates"], ["yoga"]],
    categoryNames: ["Pilates"],
    parentCategoryNames: ["Saúde", "Lazer"],
  },
  {
    name: "Cinema",
    phrases: [["cinema"], ["teatro"]],
    categoryNames: ["Cinema"],
    parentCategoryNames: ["Lazer"],
  },
  {
    name: "Viagem",
    phrases: [
      ["agencia", "de", "viagem"],
      ["agencia", "de", "viagens"],
      ["turismo"],
      ["passagem", "aerea"],
      ["passagens", "aereas"],
    ],
    categoryNames: ["Viagem"],
    parentCategoryNames: ["Lazer"],
  },
  {
    name: "Salão de beleza",
    phrases: [["salao", "de", "beleza"], ["manicure"], ["estetica"], ["spa"]],
    categoryNames: ["Salão de beleza", "Beleza"],
    parentCategoryNames: ["Saúde", "Lazer"],
  },
  {
    name: "Gráfica",
    phrases: [["grafica"], ["copiadora"]],
    categoryNames: ["Gráfica"],
    parentCategoryNames: ["Compras", "Educação"],
  },
  {
    name: "Chaveiro",
    phrases: [["chaveiro"]],
    categoryNames: ["Chaveiro"],
    parentCategoryNames: ["Moradia", "Transporte"],
  },
  {
    name: "Cartório",
    phrases: [["cartorio"]],
    categoryNames: ["Cartório"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Advocacia",
    phrases: [["advocacia"], ["advogado"], ["advogados"]],
    categoryNames: ["Advocacia"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Contabilidade",
    phrases: [["contabilidade"], ["contador"]],
    categoryNames: ["Contabilidade"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Seguro",
    phrases: [["seguradora"], ["seguro"]],
    categoryNames: ["Seguro"],
    parentCategoryNames: ["Transporte", "Moradia", "Saúde"],
  },
  {
    name: "Funerária",
    phrases: [["funeraria"]],
    categoryNames: ["Funerária"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Atacado",
    phrases: [["atacado"], ["atacadista"], ["distribuidora"]],
    categoryNames: ["Atacado", "Mercado"],
    parentCategoryNames: ["Alimentação", "Compras"],
  },
  {
    name: "Shopping",
    phrases: [["shopping"]],
    categoryNames: ["Shopping"],
    parentCategoryNames: ["Compras", "Lazer"],
  },
  {
    name: "Armarinho",
    phrases: [["armarinho"], ["tecido"], ["tecidos"]],
    categoryNames: ["Armarinho"],
    parentCategoryNames: ["Compras"],
  },
  {
    name: "Colchões",
    phrases: [["colchao"], ["colchoes"]],
    categoryNames: ["Colchões", "Móveis"],
    parentCategoryNames: ["Moradia", "Compras"],
  },
  {
    name: "Tabacaria",
    phrases: [["tabacaria"], ["charutaria"]],
    categoryNames: ["Tabacaria"],
    parentCategoryNames: ["Compras", "Lazer"],
  },
  {
    name: "Brechó",
    phrases: [["brecho"], ["antiquario"]],
    categoryNames: ["Brechó"],
    parentCategoryNames: ["Compras", "Vestuário"],
  },
  {
    name: "Agropecuária",
    phrases: [["agropecuaria"], ["casa", "de", "racao"], ["viveiro"]],
    categoryNames: ["Agropecuária"],
    parentCategoryNames: ["Pets", "Compras"],
  },
  {
    name: "Consultório",
    phrases: [
      ["consultorio"],
      ["psicologia"],
      ["nutricionista"],
      ["fonoaudiologia"],
      ["ortopedia"],
      ["cardiologia"],
      ["dermatologia"],
      ["pediatria"],
      ["ginecologia"],
    ],
    categoryNames: ["Consultório", "Clínica"],
    parentCategoryNames: ["Saúde"],
  },
  {
    name: "Massagem",
    phrases: [["massagem"], ["depilacao"], ["bronzeamento"]],
    categoryNames: ["Massagem", "Beleza"],
    parentCategoryNames: ["Saúde", "Lazer"],
  },
  {
    name: "Transportadora",
    phrases: [["transportadora"], ["frete"], ["guincho"], ["mudanca"], ["mudancas"]],
    categoryNames: ["Transportadora"],
    parentCategoryNames: ["Transporte"],
  },
  {
    name: "Autoescola",
    phrases: [["autoescola"], ["despachante"], ["vistoria"]],
    categoryNames: ["Autoescola"],
    parentCategoryNames: ["Transporte", "Educação"],
  },
  {
    name: "Dedetizadora",
    phrases: [["dedetizadora"], ["dedetizacao"]],
    categoryNames: ["Dedetizadora"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Jardinagem",
    phrases: [["jardinagem"], ["jardineiro"], ["piscineiro"]],
    categoryNames: ["Jardinagem"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Segurança",
    phrases: [["monitoramento"], ["alarme"]],
    categoryNames: ["Segurança"],
    parentCategoryNames: ["Moradia"],
  },
  {
    name: "Creche",
    phrases: [["creche"], ["bercario"]],
    categoryNames: ["Creche", "Escola"],
    parentCategoryNames: ["Educação"],
  },
  {
    name: "Curso",
    phrases: [
      ["reforco", "escolar"],
      ["preparatorio"],
      ["vestibular"],
      ["escola", "de", "musica"],
      ["escola", "de", "danca"],
      ["artes", "marciais"],
    ],
    categoryNames: ["Curso"],
    parentCategoryNames: ["Educação"],
  },
  {
    name: "Boliche",
    phrases: [
      ["boliche"],
      ["kart"],
      ["parque", "aquatico"],
      ["bilheteria"],
      ["ingresso"],
      ["ingressos"],
    ],
    categoryNames: ["Boliche"],
    parentCategoryNames: ["Lazer"],
  },
  {
    name: "Assinatura",
    phrases: [["assinatura"], ["assinaturas"], ["streaming"]],
    categoryNames: ["Assinaturas"],
    parentCategoryNames: ["Lazer"],
  },
  {
    name: "Consórcio",
    phrases: [["consorcio"], ["previdencia"], ["corretora"], ["cambio"], ["loterica"]],
    categoryNames: ["Consórcio"],
    parentCategoryNames: ["Moradia", "Transporte"],
  },
  {
    name: "Rotisseria",
    phrases: [
      ["rotisseria"],
      ["marmitaria"],
      ["marmita"],
      ["tapiocaria"],
      ["creperia"],
      ["temakeria"],
      ["acaiteria"],
      ["sucaria"],
    ],
    categoryNames: ["Rotisseria", "Restaurantes"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Delivery",
    phrases: [["delivery"]],
    categoryNames: ["Delivery"],
    parentCategoryNames: ["Alimentação"],
  },
  {
    name: "Choperia",
    phrases: [["choperia"], ["pub"], ["vinoteca"]],
    categoryNames: ["Choperia", "Bar"],
    parentCategoryNames: ["Lazer", "Alimentação"],
  },
];

function suggestionTokens(description: string) {
  return normalize(description)
    .replace(documentSuffixPattern, " ")
    .split(/[^a-z]+/)
    .filter(Boolean)
    .map((token) => {
      // Portuguese plurals the type words actually use: materiais->material,
      // móveis->movel, confecções->confeccao, viagens->viagem,
      // celulares->celular, supermercados->supermercado.
      if (token.endsWith("oes")) return `${token.slice(0, -3)}ao`;
      if (token.endsWith("ens")) return `${token.slice(0, -3)}em`;
      if (/(?:ais|eis|ois)$/.test(token)) return `${token.slice(0, -2)}l`;
      if (token.endsWith("ares")) return token.slice(0, -2);
      return token.length >= 5 && token.endsWith("s") && !token.endsWith("ss")
        ? token.slice(0, -1)
        : token;
    });
}

/**
 * Category names that never suggest themselves: system/other buckets and
 * words so generic they appear in operation wording, not in a store type.
 */
// Compared after singularization, hence "outra despesa" for the category
// named "Outras despesas".
const nonSuggestingCategoryNames = new Set([
  "outra despesa",
  "outra receita",
  "outro",
  "transferencia interna",
  "pagamento",
  "ajuste de saldo",
  "ajuste de fatura",
  "repasse",
  "compra",
]);

/**
 * Suggested lançamento name from an explicit establishment/service type, or
 * from an existing category/subcategory name appearing clearly in the
 * description ("ALMOCO EXEMPLO" suggests the Almoço subcategory). The
 * earliest explicit wording wins; at the same spot the longer, more
 * specific phrase wins, so a subcategory beats its parent.
 */
export function suggestBankEntryName(
  description: string,
  existingCategoryNames: readonly string[] = [],
): BankEntryNameSuggestion | null {
  const tokens = suggestionTokens(description);
  let best: { suggestion: BankEntryNameSuggestion; index: number; length: number } | null = null;
  const categorySuggestions: Array<BankEntryNameSuggestion & { phrases: string[][] }> = [];
  for (const categoryName of existingCategoryNames) {
    const phrase = suggestionTokens(categoryName);
    if (!phrase.length || phrase.every((token) => token.length < 3)) continue;
    if (nonSuggestingCategoryNames.has(phrase.join(" "))) continue;
    if (phrase.every((token) => genericDescriptionTokens.has(token))) continue;
    categorySuggestions.push({
      name: categoryName.trim(),
      phrases: [phrase],
      categoryNames: [categoryName.trim()],
      parentCategoryNames: [],
    });
  }
  for (const { phrases, ...suggestion } of [...bankEntryNameSuggestions, ...categorySuggestions]) {
    for (const phrase of phrases) {
      for (let index = 0; index + phrase.length <= tokens.length; index += 1) {
        if (!phrase.every((token, offset) => tokens[index + offset] === token)) continue;
        // "Mercado Livre" is a marketplace, not a grocery market.
        if (suggestion.name === "Mercado" && tokens[index + phrase.length] === "livre") continue;
        if (!best || index < best.index || (index === best.index && phrase.length > best.length)) {
          best = { suggestion, index, length: phrase.length };
        }
      }
    }
  }
  return best?.suggestion ?? null;
}

export type BankCardExpenseHistoryItem = {
  id: string;
  /** Provider card account identity; history never crosses cards/people. */
  accountKey: string;
  description: string;
  amount: number;
  /** Bill cycle month (YYYY-MM), falling back to the purchase month. */
  cycleMonth: string;
  installmentNumber: number | null;
  totalInstallments: number | null;
};

/**
 * Non-installment card purchases that look like a subscription: the same
 * establishment, for exactly the same amount, in at least two distinct
 * bill cycles on the same card. No service list is involved — the card's
 * own stored history is the evidence. Installment purchases never count,
 * even when every parcel has the same amount, and a description made only
 * of operation wording ("COMPRA CARTAO") names no establishment.
 */
export function recurringCardSubscriptionIds(
  items: readonly BankCardExpenseHistoryItem[],
): Set<string> {
  const eligible = items.filter(
    (item) =>
      item.amount > 0 &&
      item.installmentNumber === null &&
      (item.totalInstallments === null || item.totalInstallments <= 1) &&
      descriptionTokens(item.description).some((token) => !genericDescriptionTokens.has(token)),
  );
  const byAccountAndAmount = new Map<string, BankCardExpenseHistoryItem[]>();
  for (const item of eligible) {
    const key = `${item.accountKey}|${Math.round(item.amount * 100)}`;
    const group = byAccountAndAmount.get(key);
    if (group) group.push(item);
    else byAccountAndAmount.set(key, [item]);
  }
  const recurring = new Set<string>();
  for (const group of byAccountAndAmount.values()) {
    // Cluster by establishment wording: banks rewrite the same merchant
    // across cycles (document suffix, branch/city tail), so exact string
    // equality would miss the repeat.
    const clusters: BankCardExpenseHistoryItem[][] = [];
    for (const item of group) {
      const cluster = clusters.find((candidate) =>
        candidate.some((other) => sameBankDescription(item.description, other.description)),
      );
      if (cluster) cluster.push(item);
      else clusters.push([item]);
    }
    for (const cluster of clusters) {
      const cycles = new Set(cluster.map((item) => item.cycleMonth));
      if (cycles.size < 2) continue;
      for (const item of cluster) recurring.add(item.id);
    }
  }
  return recurring;
}

function dayDistance(a: string, b: string) {
  return Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000));
}

/**
 * Distance to the bank movement. An entry already baixado in the app has an
 * authoritative settlement date, so only that counts. Otherwise the
 * due/purchase date is the reference.
 */
function candidateDistance(candidate: BankSyncMatchCandidate, date: string) {
  if (candidate.alreadySettled && candidate.settledDate && candidate.settledAmount == null)
    return dayDistance(candidate.settledDate, date);
  return dayDistance(candidate.dueDate ?? candidate.purchaseDate, date);
}

/** Signed distance: positive when the bank movement is before the reference date. */
function candidateDaysEarly(candidate: BankSyncMatchCandidate, date: string) {
  const reference =
    candidate.alreadySettled && candidate.settledDate && candidate.settledAmount == null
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
  target: {
    amount: number;
    date: string;
    description: string;
    direction?: BankSyncDirection;
    sourceBank?: string | null;
  },
  candidates: readonly T[],
  learnedTargetName?: string | null,
): BankSyncDecision<T> {
  const direction = target.direction ?? "debit";
  const billPayment = direction === "debit" && isCardBillPayment(target.description);
  const pool = candidates.filter((candidate) => {
    if (direction === "credit") return candidate.kind === "income";
    if (candidate.kind === "income") return false;
    // An entry already settled with a known bank amount is only eligible
    // again for another payment toward the same card bill (partial/advance);
    // it must never compete for ordinary expenses.
    if (candidate.alreadySettled && candidate.settledAmount != null)
      return billPayment && candidate.kind === "invoice";
    return true;
  });
  if (billPayment) return decideCardBillPayment(target, pool, learnedTargetName);
  const primary = decideInWindow(target, pool, learnedTargetName, bankSyncToleranceDays);
  if (primary.status !== "none") return primary;
  // Nothing close: the bill may have been paid weeks before its due date.
  return decideInWindow(target, pool, learnedTargetName, bankSyncEarlyToleranceDays);
}

/**
 * Card bill payment (full, partial or advance while the bill is still open):
 * link it to the card lançamento instead of creating another expense.
 * Occurrence choice follows the due date: a late unpaid bill wins over the
 * next cycle, an advance after the previous due date goes to the next
 * cycle, and a further payment before the due date accumulates on the same
 * bill. Distinct cards are only chosen automatically when a learned link,
 * an institution token or the exact expected amount identifies one.
 */
function decideCardBillPayment<T extends BankSyncMatchCandidate>(
  target: { amount: number; date: string; description: string; sourceBank?: string | null },
  pool: readonly T[],
  learnedTargetName?: string | null,
): BankSyncDecision<T> {
  const invoices = pool.filter(
    (candidate) => candidate.kind === "invoice" || invoicePattern.test(normalize(candidate.name)),
  );
  const eligible = invoices.filter((candidate) => {
    const daysEarly = candidateDaysEarly(candidate, target.date);
    // Advance payments can land early in the cycle; late payment tolerance
    // stays the normal one so an old settled bill is never topped up.
    return daysEarly <= 45 && daysEarly >= -bankSyncToleranceDays;
  });
  if (!eligible.length) return decision("none", false, null, [], "none");

  const due = (candidate: T) => candidate.dueDate ?? candidate.purchaseDate;
  const rank = (candidate: T) => {
    const settledWithAmount = candidate.alreadySettled && candidate.settledAmount != null;
    if (due(candidate) < target.date && !settledWithAmount) return 0; // late, still unpaid
    if (due(candidate) >= target.date) return 1; // current or next cycle
    return 2; // previous cycle already paid: an advance belongs to the next
  };
  const bestRank = Math.min(...eligible.map(rank));
  let options = eligible.filter((candidate) => rank(candidate) === bestRank);

  const identityTokens = new Set(nameTokens(`${target.description} ${target.sourceBank ?? ""}`));
  const identified = options.filter((candidate) =>
    nameTokens([candidate.name, ...(candidate.identityNames ?? [])].join(" "))
      .filter(
        (token) => !["cartao", "fatura", "banco", "credito", "meupluggy", "pluggy"].includes(token),
      )
      .some((token) => identityTokens.has(token)),
  );
  if (learnedTargetName) {
    const learned = options.filter(
      (candidate) => normalize(candidate.name) === normalize(learnedTargetName),
    );
    if (learned.length) {
      // A generic bill-payment description learned for one person's card
      // must never settle the other person's card at the same institution:
      // with distinct cards in play, the learned link only counts when the
      // institution/person token or the exact total identifies that card.
      const distinctNames = new Set(options.map((candidate) => normalize(candidate.name)));
      const identifiedLearned =
        identified.length > 0 &&
        identified.every((candidate) => normalize(candidate.name) === normalize(learnedTargetName));
      const exactLearned = learned.some(
        (candidate) =>
          Math.abs(candidate.amount) > 1 &&
          candidate.settledAmount == null &&
          Math.abs(Math.abs(candidate.amount) - target.amount) < 0.005,
      );
      if (distinctNames.size > 1 && !identifiedLearned && !exactLearned) {
        const sorted = [...options].sort((a, b) => due(a).localeCompare(due(b)));
        return decision("multiple", false, null, sorted.slice(0, 5), "ambiguous");
      }
      options = learned;
    }
  }
  if (identified.length && identified.length < options.length) options = identified;
  const exact = eligible.filter(
    (candidate) =>
      Math.abs(candidate.amount) > 1 &&
      candidate.settledAmount == null &&
      Math.abs(Math.abs(candidate.amount) - target.amount) < 0.005,
  );
  // An exact total on a different card contradicts the institution guess
  // (the other entry may simply lack its institution link): ask, never
  // settle the wrong person's bill.
  if (exact.length && !exact.some((candidate) => options.includes(candidate))) {
    const sorted = [...new Set([...options, ...exact])].sort((a, b) =>
      due(a).localeCompare(due(b)),
    );
    return decision("multiple", false, null, sorted.slice(0, 5), "ambiguous");
  }
  if (exact.length && exact.length < options.length) options = exact;

  const names = new Set(options.map((candidate) => normalize(candidate.name)));
  const sorted = [...options].sort(
    (a, b) =>
      due(a).localeCompare(due(b)) ||
      candidateDistance(a, target.date) - candidateDistance(b, target.date),
  );
  if (names.size > 1) return decision("multiple", false, null, sorted.slice(0, 5), "ambiguous");
  return decision("single", true, sorted[0], sorted, "invoice");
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
  // A generic learned description must not auto-settle an entry when the
  // amount is implausible for it.
  // Variable bills identified in the description may swing more;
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

  // Income (salary on fixed days): amount is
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

  // Placeholder amount (card/other bills entered as 0, 0.01 or 1):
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

  // Identified transfer.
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
      // Already baixado on the exact day the bank debit happened.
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

  // Approximate amount (variable utility bills and similar): needs description support to settle alone.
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

export type BankSyncAccountCandidate = {
  id: string;
  name: string;
  isArchived?: boolean;
};

const bankAccountNameKey = (value: string) =>
  normalize(value)
    .replace(
      /\b(banco|conta|corrente|pagamentos|pagamento|instituicao|financeira|s\.?a\.?)\b/g,
      " ",
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

/**
 * Picks the financial account for a bank movement. Institution alone is not
 * identity in a shared account: two people can hold accounts at the same
 * bank, distinguished by the person in the account name. When the person
 * does not distinguish between same-bank accounts, return null rather than
 * settling onto the other person's account. Undefined means no account at
 * that institution exists yet (the caller may create one); an aggregator
 * name is also undefined and must never become an account.
 */
export function selectBankSyncAccountId(
  accounts: readonly BankSyncAccountCandidate[],
  sourceBank?: string | null,
  personName?: string | null,
  options?: { personIsAdmin?: boolean },
): string | null | undefined {
  const name = sourceBank?.trim().slice(0, 120);
  // An aggregator connector is not a bank account.
  if (!name || /^(meu\s?pluggy|pluggy|open finance)$/i.test(name)) return undefined;
  const key = bankAccountNameKey(name);
  if (!key) return undefined;

  const contained = accounts.filter((account) => {
    if (account.isArchived) return false;
    const accountKey = bankAccountNameKey(account.name);
    return accountKey && (key.includes(accountKey) || accountKey.includes(key));
  });
  if (!contained.length) return undefined;

  const personTokens = new Set(nameTokens(personName).filter((token) => token.length > 2));
  if (personTokens.size) {
    const scored = contained
      .map((account) => ({
        account,
        score: nameTokens(account.name).filter((token) => personTokens.has(token)).length,
      }))
      .sort((a, b) => b.score - a.score || a.account.name.length - b.account.name.length);
    if (scored[0].score > 0 && scored[0].score > (scored[1]?.score ?? 0)) {
      return scored[0].account.id;
    }
    if (scored[0].score > 0) return null;
    // No account at this bank carries this person's name. The data owner's
    // own account is usually named by the bank alone, so it still resolves
    // for them; for anyone else the only same-bank account is the other
    // person's — report "none yet" so the caller creates theirs instead of
    // settling onto the wrong account.
    if (options?.personIsAdmin === false) return undefined;
  }

  if (contained.length === 1) return contained[0].id;
  const exact = contained.filter((account) => bankAccountNameKey(account.name) === key);
  return exact.length === 1 ? exact[0].id : null;
}
