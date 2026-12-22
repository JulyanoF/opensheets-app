import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bankSyncDescriptionKey, decideBankSyncMatch } from "./bank-sync";

const candidate = (
  id: string,
  name: string,
  amount: number,
  kind: "expense" | "invoice" | "transfer" = "expense",
  dueDate = "2026-12-20",
) => ({ id, name, amount, kind, dueDate, purchaseDate: dueDate });

describe("decideBankSyncMatch", () => {
  it("exact single settles", () => {
    const d = decideBankSyncMatch(
      { amount: 150, date: "2026-12-20", description: "PAGAMENTO ENERGIA" },
      [candidate("a", "Energia", 150), candidate("b", "Internet", 90)],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "a");
  });

  it("Copel approximate amount with description settles", () => {
    const d = decideBankSyncMatch(
      { amount: 213.47, date: "2026-12-19", description: "DEB AUTOMATICO COPEL DISTRIBUICAO" },
      [candidate("luz", "Copel luz", 180), candidate("net", "Internet", 120)],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.reason, "approximate");
    assert.equal(d.suggested?.id, "luz");
  });

  it("approximate without description asks", () => {
    const d = decideBankSyncMatch(
      { amount: 213.47, date: "2026-12-19", description: "DEBITO AUTOMATICO" },
      [candidate("luz", "Luz", 180)],
    );
    assert.equal(d.automatic, false);
    assert.equal(d.candidates.length, 1);
  });

  it("Nubank card invoice with dynamic amount settles by description", () => {
    const d = decideBankSyncMatch(
      { amount: 1847.32, date: "2026-12-20", description: "PAGAMENTO FATURA NUBANK" },
      [
        candidate("fatura", "Fatura Nubank", 1500, "invoice"),
        candidate("aluguel", "Aluguel", 1800),
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.reason, "invoice");
  });

  it("apartamento transfer of exactly 1300 settles", () => {
    const d = decideBankSyncMatch(
      {
        amount: 1300,
        date: "2026-12-10",
        description: "DEBITO AUTOMATICO TRANSFERENCIA CAIXA ECONOMICA",
      },
      [
        candidate("apto", "Apartamento", 1300, "transfer", "2026-12-10"),
        candidate("outro", "Financiamento", 1300, "expense", "2026-12-10"),
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "apto");
  });

  it("boleto exact among ties uses description", () => {
    const d = decideBankSyncMatch(
      { amount: 499.9, date: "2026-12-15", description: "PAG BOLETO CONDOMINIO EDIFICIO" },
      [
        candidate("cond", "Condominio", 499.9, "expense", "2026-12-15"),
        candidate("academia", "Academia", 499.9, "expense", "2026-12-15"),
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "cond");
  });

  it("ambiguous tie asks confirmation", () => {
    const d = decideBankSyncMatch({ amount: 200, date: "2026-12-20", description: "PAGAMENTO" }, [
      candidate("a", "Aluguel", 200),
      candidate("b", "Condominio", 200),
    ]);
    assert.equal(d.automatic, false);
    assert.equal(d.status, "multiple");
  });

  it("learned link settles next month even with new amount", () => {
    const d = decideBankSyncMatch(
      { amount: 260.1, date: "2027-01-19", description: "DEB AUTOMATICO COPEL 123456" },
      [candidate("luz", "Copel luz", 180, "expense", "2027-01-20")],
      "Copel luz",
    );
    assert.equal(d.automatic, true);
    assert.equal(d.reason, "learned");
  });

  it("description key drops numbers", () => {
    assert.equal(bankSyncDescriptionKey("DEB AUTOMATICO COPEL 123456 789"), "deb automatico copel");
  });
});
