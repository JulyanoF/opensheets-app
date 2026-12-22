import { getDescriptionSimilarity } from "./reconciliation";

export const bankSyncProviders = ["pluggy"] as const;
export const bankSyncMatchStatuses = ["pending", "auto", "confirmed", "ignored"] as const;
export type BankSyncMatchStatus = (typeof bankSyncMatchStatuses)[number];
export const bankSyncToleranceDays = 10;
export const bankSyncLookbackDays = 45;
/** Approximate bills (luz, água) may differ from the configured amount by this much. */
export const bankSyncApproximateToleranceRatio = 0.35;
export const bankSyncApproximateToleranceFloor = 40;

export type BankSyncCandidateKind = "expense" | "invoice" | "transfer";

export type BankSyncMatchCandidate = {
  id: string;
  name: string;
  amount: number;
  dueDate: string | null;
  purchaseDate: string;
  kind: BankSyncCandidateKind;
};

export type BankSyncDecision<T extends BankSyncMatchCandidate> = {
  status: "none" | "single" | "multiple";
  automatic: boolean;
  suggested: T | null;
  candidates: T[];
  reason: "learned" | "invoice" | "transfer" | "exact" | "approximate" | "ambiguous" | "none";
};

const invoicePattern = /fatura|cartao|cartão|credito|crédito/;
const transferPattern = /transfer|pix|caixa|debito automatico|débito automático|apartamento/;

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

export function decideBankSyncMatch<T extends BankSyncMatchCandidate>(
  target: { amount: number; date: string; description: string },
  candidates: readonly T[],
  learnedTargetName?: string | null,
): BankSyncDecision<T> {
  const description = normalize(target.description);
  const inWindow = candidates.filter(
    (candidate) =>
      dayDistance(candidate.dueDate ?? candidate.purchaseDate, target.date) <=
      bankSyncToleranceDays,
  );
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
        dayDistance(a.dueDate ?? a.purchaseDate, target.date) -
          dayDistance(b.dueDate ?? b.purchaseDate, target.date),
    );

  // Learned link: this description was confirmed for that lançamento before.
  if (learnedTargetName) {
    const learned = inWindow.filter(
      (candidate) => normalize(candidate.name) === normalize(learnedTargetName),
    );
    if (learned.length === 1) return decision("single", true, learned[0], learned, "learned");
    if (learned.length > 1) return decision("multiple", false, null, learned, "ambiguous");
  }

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
      dayDistance(only.dueDate ?? only.purchaseDate, target.date) <= 3;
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
