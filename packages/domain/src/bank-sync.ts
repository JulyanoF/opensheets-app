import { getDescriptionSimilarity } from "./reconciliation";

export const bankSyncProviders = ["pluggy"] as const;
export const bankSyncMatchStatuses = ["pending", "auto", "confirmed", "ignored"] as const;
export type BankSyncMatchStatus = (typeof bankSyncMatchStatuses)[number];
export const bankSyncToleranceDays = 10;
/**
 * Bills are often paid as soon as the boleto arrives, weeks before the due
 * date (Copel due on the 20th, paid on the 28th of the previous month = 22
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

const invoicePattern = /fatura|cartao|cartão|credito|crédito/;
const transferPattern = /transfer|pix|caixa|debito automatico|débito automático|apartamento/;
const incomePattern =
  /salario|pagamento|provento|remuneracao|adiantamento|ordenado|vencimento|credito em conta|ted recebida|pix recebido/;

function normalize(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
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
 * authoritative settlement date, so only that counts (the November Copel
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
  if (learnedTargetName) {
    const learned = inWindow.filter(
      (candidate) => normalize(candidate.name) === normalize(learnedTargetName),
    );
    if (learned.length === 1) return decision("single", true, learned[0], learned, "learned");
    if (learned.length > 1) return decision("multiple", false, null, learned, "ambiguous");
  }

  // Income (salário dia 5/20 no Next, Bradesco da Bárbara): amount is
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

  // Approximate amount (Copel e afins): needs description support to settle alone.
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
