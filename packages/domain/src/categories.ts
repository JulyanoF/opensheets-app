import type { BudgetBucket } from "./budget-rule";

export const categoryTypes = ["income", "expense"] as const;
export type CategoryType = (typeof categoryTypes)[number];
export const internalTransferCategoryName = "Transferência interna";
export const invoicePaymentCategoryName = "Pagamentos";
export const balanceAdjustmentCategoryName = "Ajuste de saldo";
export const invoiceAdjustmentCategoryName = "Ajustes de fatura";
export const yieldCategoryName = "Rendimentos";
export const personSettlementCategoryName = "Repasses";
export const otherExpenseCategoryName = "Outras despesas";
export const otherIncomeCategoryName = "Outras receitas";
/** Suggested for interest and fines paid with a late bill; users may pick any expense category. */
export const lateChargeCategoryName = "Juros e multas";

export type CategoryCreateDraft = {
  userId: string;
  name: string;
  type: CategoryType;
  icon: string | null;
  isSystem: boolean;
  parentId?: string | null;
  budgetBucket?: BudgetBucket | null;
};

export type CategoryHierarchyNode = {
  id: string;
  type: CategoryType;
  parentId?: string | null;
  isSystem: boolean;
};

export class CategoryConstraintError extends Error {
  constructor(
    public readonly code:
      | "category_invalid_parent"
      | "category_has_children"
      | "category_name_conflict"
      | "category_in_use",
  ) {
    super(code);
  }
}

export function assertCategoryHierarchy(input: {
  id?: string;
  type: CategoryType;
  parentId: string | null;
  categories: readonly CategoryHierarchyNode[];
}) {
  const children = input.categories.filter(
    (category) => category.parentId === input.id && input.id !== undefined,
  );
  if (
    children.length &&
    (input.parentId !== null || children.some((child) => child.type !== input.type))
  ) {
    throw new CategoryConstraintError("category_has_children");
  }
  if (input.parentId === null) return;
  const parent = input.categories.find((category) => category.id === input.parentId);
  if (
    !parent ||
    parent.id === input.id ||
    parent.parentId ||
    parent.isSystem ||
    parent.type !== input.type
  ) {
    throw new CategoryConstraintError("category_invalid_parent");
  }
}

export function expandCategoryIds(
  categories: readonly Pick<CategoryHierarchyNode, "id" | "parentId">[],
  selectedIds: readonly string[],
) {
  const selected = new Set(selectedIds);
  return [
    ...new Set([
      ...selectedIds,
      ...categories
        .filter((category) => category.parentId && selected.has(category.parentId))
        .map((category) => category.id),
    ]),
  ];
}

export function createCategoryDraft(
  input: Omit<CategoryCreateDraft, "isSystem">,
): CategoryCreateDraft {
  return {
    ...input,
    name: input.name.trim(),
    icon: input.icon?.trim() || null,
    // 50/30/20 pillars classify outflows; income categories form the base.
    budgetBucket: input.type === "expense" ? (input.budgetBucket ?? null) : null,
    isSystem: false,
  };
}

/** A subcategory inherits its parent pillar unless it defines its own. */
export function resolveCategoryBudgetBucket(
  categoryBucket: BudgetBucket | null | undefined,
  parentCategoryBucket: BudgetBucket | null | undefined,
): BudgetBucket | null {
  return categoryBucket ?? parentCategoryBucket ?? null;
}

export function canChangeCategoryType(input: {
  currentType: CategoryType;
  nextType: CategoryType;
  hasFinancialReferences: boolean;
}) {
  return input.currentType === input.nextType || !input.hasFinancialReferences;
}

const defaultCategoryDefinitions: Array<{
  name: string;
  type: CategoryType;
  icon: string;
  isSystem?: boolean;
  budgetBucket?: BudgetBucket;
}> = [
  {
    name: balanceAdjustmentCategoryName,
    type: "expense",
    icon: "circle-dollar-sign",
    isSystem: true,
  },
  { name: "Alimentação", type: "expense", icon: "utensils", budgetBucket: "needs" },
  { name: "Transporte", type: "expense", icon: "bus", budgetBucket: "needs" },
  { name: "Moradia", type: "expense", icon: "home", budgetBucket: "needs" },
  { name: "Saúde", type: "expense", icon: "heart-pulse", budgetBucket: "needs" },
  { name: "Educação", type: "expense", icon: "book-open", budgetBucket: "needs" },
  { name: "Lazer", type: "expense", icon: "gamepad", budgetBucket: "wants" },
  { name: "Compras", type: "expense", icon: "shopping-bag", budgetBucket: "wants" },
  { name: "Assinaturas", type: "expense", icon: "repeat", budgetBucket: "wants" },
  { name: "Pets", type: "expense", icon: "paw-print" },
  { name: "Mercado", type: "expense", icon: "shopping-basket", budgetBucket: "needs" },
  { name: "Restaurantes", type: "expense", icon: "restaurant", budgetBucket: "wants" },
  { name: "Delivery", type: "expense", icon: "bike", budgetBucket: "wants" },
  { name: "Energia e água", type: "expense", icon: "zap", budgetBucket: "needs" },
  { name: "Internet", type: "expense", icon: "wifi", budgetBucket: "needs" },
  { name: "Vestuário", type: "expense", icon: "shirt", budgetBucket: "wants" },
  { name: "Viagem", type: "expense", icon: "plane", budgetBucket: "wants" },
  { name: "Presentes", type: "expense", icon: "gift", budgetBucket: "wants" },
  { name: invoicePaymentCategoryName, type: "expense", icon: "receipt", isSystem: true },
  {
    name: invoiceAdjustmentCategoryName,
    type: "expense",
    icon: "receipt-text",
    isSystem: true,
  },
  { name: lateChargeCategoryName, type: "expense", icon: "clock", budgetBucket: "savings" },
  { name: otherExpenseCategoryName, type: "expense", icon: "more-horizontal" },
  { name: "Salário", type: "income", icon: "wallet" },
  { name: "Freelance", type: "income", icon: "briefcase" },
  { name: yieldCategoryName, type: "income", icon: "trending-up" },
  { name: personSettlementCategoryName, type: "income", icon: "hand-coins", isSystem: true },
  { name: "Investimentos", type: "income", icon: "chart" },
  { name: "Vendas", type: "income", icon: "store" },
  { name: "Prêmios", type: "income", icon: "medal" },
  { name: "Reembolso", type: "income", icon: "refresh-cw" },
  { name: "Aluguel recebido", type: "income", icon: "building" },
  { name: otherIncomeCategoryName, type: "income", icon: "more-horizontal" },
  {
    name: balanceAdjustmentCategoryName,
    type: "income",
    icon: "circle-dollar-sign",
    isSystem: true,
  },
  {
    name: internalTransferCategoryName,
    type: "income",
    icon: "arrow-left-right",
    isSystem: true,
  },
];

export function otherCategoryNameForType(type: CategoryType) {
  return type === "income" ? otherIncomeCategoryName : otherExpenseCategoryName;
}

/**
 * Category for an entry created from a bank movement (named by the user or
 * from an income schedule). Migrated accounts may have no category of the
 * movement type at all, so this returns null and the caller creates the
 * default "other" category instead of failing the confirmation.
 */
export function selectBankEntryCategory<
  T extends { name: string; type: CategoryType; isSystem: boolean; parentId?: string | null },
>(
  categories: readonly T[],
  type: CategoryType,
  preferred?: { categoryNames?: readonly string[]; parentCategoryNames?: readonly string[] },
): T | null {
  const usable = categories.filter((category) => category.type === type && !category.isSystem);
  const normalizedName = (name: string) =>
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLocaleLowerCase("pt-BR");
  // A suggested establishment name ("Padaria") lands in the compatible
  // category the account already has: the specific subcategory/category
  // first, then its parent ("Alimentação"), never a category invented here.
  for (const name of preferred?.categoryNames ?? []) {
    const match = usable.find((category) => normalizedName(category.name) === normalizedName(name));
    if (match) return match;
  }
  for (const name of preferred?.parentCategoryNames ?? []) {
    const match =
      usable.find(
        (category) => !category.parentId && normalizedName(category.name) === normalizedName(name),
      ) ?? usable.find((category) => normalizedName(category.name) === normalizedName(name));
    if (match) return match;
  }
  const otherName = otherCategoryNameForType(type).toLowerCase();
  return (
    usable.find(
      (category) => !category.parentId && category.name.trim().toLowerCase() === otherName,
    ) ??
    usable.find((category) => category.name.trim().toLowerCase() === otherName) ??
    usable.find((category) => !category.parentId) ??
    usable[0] ??
    null
  );
}

export function createDefaultCategoryDrafts(userId: string): CategoryCreateDraft[] {
  return defaultCategoryDefinitions.map((category) => ({
    ...category,
    userId,
    budgetBucket: category.type === "expense" ? (category.budgetBucket ?? null) : null,
    isSystem: category.isSystem ?? false,
  }));
}
