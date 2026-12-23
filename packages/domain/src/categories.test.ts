import assert from "node:assert/strict";
import test from "node:test";
import {
  assertCategoryHierarchy,
  type CategoryHierarchyNode,
  expandCategoryIds,
  selectBankEntryCategory,
} from "./categories";

const categories: CategoryHierarchyNode[] = [
  { id: "home", type: "expense", parentId: null, isSystem: false },
  { id: "light", type: "expense", parentId: "home", isSystem: false },
  { id: "travel", type: "expense", parentId: null, isSystem: false },
  { id: "salary", type: "income", parentId: null, isSystem: false },
  { id: "system", type: "expense", parentId: null, isSystem: true },
];

test("category families include direct and child IDs once while a child remains independent", () => {
  assert.deepEqual(expandCategoryIds(categories, ["home", "light", "home"]), ["home", "light"]);
  assert.deepEqual(expandCategoryIds(categories, ["light"]), ["light"]);
  assert.deepEqual(expandCategoryIds(categories, ["missing"]), ["missing"]);
  assert.deepEqual(expandCategoryIds(categories, []), []);
});

test("subcategories can move between root categories of the same type or become roots", () => {
  assert.doesNotThrow(() =>
    assertCategoryHierarchy({ id: "light", type: "expense", parentId: "travel", categories }),
  );
  assert.doesNotThrow(() =>
    assertCategoryHierarchy({ id: "light", type: "expense", parentId: null, categories }),
  );
});

test("hierarchy rejects foreign or missing parents, third levels, system parents and type mismatches", () => {
  for (const parentId of ["foreign", "light", "system", "salary"]) {
    assert.throws(() => assertCategoryHierarchy({ type: "expense", parentId, categories }), {
      code: "category_invalid_parent",
    });
  }
});

test("hierarchy rejects self-reference, moving a group under its child and changing a group's type", () => {
  assert.throws(
    () => assertCategoryHierarchy({ id: "light", type: "expense", parentId: "light", categories }),
    { code: "category_invalid_parent" },
  );
  assert.throws(
    () => assertCategoryHierarchy({ id: "home", type: "expense", parentId: "light", categories }),
    { code: "category_has_children" },
  );
  assert.throws(
    () => assertCategoryHierarchy({ id: "home", type: "income", parentId: null, categories }),
    { code: "category_has_children" },
  );
});

test("bank entry category prefers the other category of the movement type", () => {
  const rows = [
    { id: "a", name: "Salário", type: "income" as const, isSystem: false, parentId: null },
    { id: "b", name: "Outras receitas", type: "income" as const, isSystem: false, parentId: null },
    { id: "c", name: "Outras despesas", type: "expense" as const, isSystem: false, parentId: null },
  ];
  assert.equal(selectBankEntryCategory(rows, "income")?.id, "b");
  assert.equal(selectBankEntryCategory(rows, "expense")?.id, "c");
});

test("bank entry category is null when the account has none of the type, so caller creates it", () => {
  const rows = [
    { id: "a", name: "Mercado", type: "expense" as const, isSystem: false, parentId: null },
    { id: "b", name: "Repasses", type: "income" as const, isSystem: true, parentId: null },
  ];
  assert.equal(selectBankEntryCategory(rows, "income"), null);
  assert.equal(selectBankEntryCategory(rows, "expense")?.id, "a");
});

test("bank entry category uses the compatible existing category for a suggested name", () => {
  const rows = [
    { id: "food", name: "Alimentação", type: "expense" as const, isSystem: false, parentId: null },
    { id: "bakery", name: "Padaria", type: "expense" as const, isSystem: false, parentId: "food" },
    {
      id: "other",
      name: "Outras despesas",
      type: "expense" as const,
      isSystem: false,
      parentId: null,
    },
  ];
  const preferred = { categoryNames: ["Padaria"], parentCategoryNames: ["Alimentação"] };
  assert.equal(selectBankEntryCategory(rows, "expense", preferred)?.id, "bakery");
  assert.equal(
    selectBankEntryCategory(
      rows.filter((row) => row.id !== "bakery"),
      "expense",
      preferred,
    )?.id,
    "food",
  );
  assert.equal(
    selectBankEntryCategory(
      rows.filter((row) => row.id === "other"),
      "expense",
      preferred,
    )?.id,
    "other",
  );
});
