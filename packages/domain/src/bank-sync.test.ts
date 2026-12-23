import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bankDescriptionKeysMatch,
  bankPayrollCreditType,
  bankReceiptDescriptionKey,
  bankSyncDescriptionKey,
  decideBankSyncMatch,
  incomeScheduleExpectedDates,
  isOwnBankTransfer,
  isVacationCredit,
  namedReceiptEvidenceMatches,
  neutralOwnTransferIds,
  recurringCardSubscriptionIds,
  sameBankDescription,
  sameBankReceiptDescription,
  selectBankSyncAccountId,
  suggestBankEntryName,
} from "./bank-sync";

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

  it("Conta de luz approximate amount with description settles", () => {
    const d = decideBankSyncMatch(
      { amount: 213.47, date: "2026-12-19", description: "DEB AUTOMATICO COMPANHIA DE LUZ" },
      [candidate("luz", "Conta de luz", 180), candidate("net", "Internet", 120)],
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

  it("card invoice with dynamic amount settles by description", () => {
    const d = decideBankSyncMatch(
      { amount: 1847.32, date: "2026-12-20", description: "PAGAMENTO FATURA CARTAO" },
      [
        candidate("fatura", "Fatura cartão", 1500, "invoice"),
        candidate("aluguel", "Aluguel", 1800),
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.reason, "invoice");
  });

  it("identified transfer of exact amount settles", () => {
    const d = decideBankSyncMatch(
      {
        amount: 1200,
        date: "2026-12-10",
        description: "DEBITO AUTOMATICO TRANSFERENCIA CAIXA ECONOMICA",
      },
      [
        candidate("apto", "Aluguel", 1200, "transfer", "2026-12-10"),
        candidate("outro", "Financiamento", 1200, "expense", "2026-12-10"),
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
      { amount: 260.1, date: "2027-01-19", description: "DEB AUTOMATICO LUZ 123456" },
      [candidate("luz", "Conta de luz", 180, "expense", "2027-01-20")],
      "Conta de luz",
    );
    assert.equal(d.automatic, true);
    assert.equal(d.reason, "learned");
  });

  it("learned generic Pix does not auto-settle with implausible amount", () => {
    const d = decideBankSyncMatch(
      {
        amount: 70,
        date: "2026-12-06",
        description: "Transferência enviada pelo Pix João Silva",
      },
      [candidate("tel", "Telefonia", 38, "expense", "2026-12-20")],
      "Telefonia",
    );
    assert.equal(d.automatic, false);
    assert.equal(d.status, "multiple");
    assert.equal(d.candidates[0]?.id, "tel");
  });

  it("description key drops numbers and operation wording", () => {
    assert.equal(bankSyncDescriptionKey("DEB AUTOMATICO LUZ 123456 789"), "luz");
    assert.equal(
      bankSyncDescriptionKey("Compra no débito - Loja Exemplo"),
      bankSyncDescriptionKey("Pix enviado - LOJA EXEMPLO LTDA"),
    );
  });

  it("same establishment matches across bank wordings, different stores do not", () => {
    assert.equal(
      sameBankDescription(
        "Compra no débito - Supermercado Exemplo",
        "COMPRA CARTAO DEBITO SUPERMERCADOS EXEMPLO CIDADE ALTA",
      ),
      true,
    );
    assert.equal(
      sameBankDescription("Compra no débito - Loja Exemplo", "Compra no débito - Outra Loja"),
      false,
    );
    // A single generic word never claims every establishment containing it.
    assert.equal(sameBankDescription("MERCADO", "MERCADO EXEMPLO"), false);
  });

  it("document number suffix is ignored, digits in the store name are kept", () => {
    const first = "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 111111";
    const second = "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 2222";
    assert.equal(bankSyncDescriptionKey(first), bankSyncDescriptionKey(second));
    assert.equal(sameBankDescription(first, second), true);
    // The digit glued to the establishment name is part of the name: a
    // different branch number is a different establishment.
    assert.equal(
      sameBankDescription(first, "COMPRA CARTAO VISA - ATACADO EXEMPLO4 - DOCTO: 111111"),
      false,
    );
    // Equivalent document suffixes the provider uses.
    assert.equal(
      sameBankDescription(first, "COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOC 333333"),
      true,
    );
    assert.equal(
      sameBankDescription(first, "COMPRA CARTAO VISA - ATACADO EXEMPLO3 DOCUMENTO: 4444"),
      true,
    );
  });

  it("receipt key keeps sender and text, ignoring every number and code", () => {
    assert.equal(
      bankReceiptDescriptionKey("12 PIX RECEBIDO MARINA EXEMPLO COD 98765"),
      bankReceiptDescriptionKey("PIX RECEBIDO MARINA EXEMPLO 3456"),
    );
    assert.equal(
      sameBankReceiptDescription(
        "PIX RECEBIDO MARINA EXEMPLO123",
        "Transferência recebida Marina Exemplo 456",
      ),
      true,
    );
    assert.equal(
      sameBankReceiptDescription("PIX RECEBIDO MARINA EXEMPLO", "PIX RECEBIDO MARINA OUTRA"),
      false,
    );
    // Salary and salary advance are different texts even from one employer.
    assert.equal(
      sameBankReceiptDescription(
        "CREDITO SALARIO EMPRESA EXEMPLO 111",
        "CREDITO ADIANTAMENTO SALARIAL EMPRESA EXEMPLO 222",
      ),
      false,
    );
  });

  it("named receipt evidence allows similar amount and cycle date, not a different Pix", () => {
    const prior = { amount: 25, date: "2026-11-10" };
    assert.equal(namedReceiptEvidenceMatches(prior, { amount: 25, date: "2027-03-18" }), true);
    assert.equal(namedReceiptEvidenceMatches(prior, { amount: 27.5, date: "2026-12-12" }), true);
    assert.equal(namedReceiptEvidenceMatches(prior, { amount: 60, date: "2026-12-12" }), false);
    assert.equal(namedReceiptEvidenceMatches(prior, { amount: 27.5, date: "2026-12-25" }), false);
  });

  it("salary advance is payroll, not vacation", () => {
    assert.equal(bankPayrollCreditType("CREDITO ADIANTAMENTO SALARIAL 123"), "advance");
    assert.equal(bankPayrollCreditType("CREDITO SALARIO EMPRESA EXEMPLO"), "salary");
    assert.equal(bankPayrollCreditType("TED C SAL P/ C CORRENTE"), "payroll");
    assert.equal(bankPayrollCreditType("ADIANTAMENTO FERIAS"), "vacation");
    assert.equal(isVacationCredit("ADIANTAMENTO SALARIAL"), false);
    assert.equal(isVacationCredit("ADIANTAMENTO DE FERIAS"), true);
  });

  it("legacy learned key stored with a document number still matches", () => {
    const key = bankSyncDescriptionKey("COMPRA CARTAO VISA - ATACADO EXEMPLO3 - DOCTO: 2222");
    // Key stored by an older version: operation wording, the establishment
    // digit stripped and the document number kept.
    assert.equal(
      bankDescriptionKeysMatch("compra cartao visa atacado exemplo docto 111111", key),
      true,
    );
    assert.equal(
      bankDescriptionKeysMatch("compra cartao visa atacado exemplo4 docto 111111", key),
      false,
    );
  });
});

describe("decideBankSyncMatch income and placeholder amounts", () => {
  it("salary credit day 5 settles the single open income with real amount", () => {
    const d = decideBankSyncMatch(
      {
        amount: 5231.77,
        date: "2026-12-05",
        description: "CREDITO SALARIO",
        direction: "credit",
      },
      [
        {
          id: "sal",
          name: "Salário mensal",
          amount: 5000,
          kind: "income" as const,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
        },
        {
          id: "luz",
          name: "Conta de luz",
          amount: 180,
          kind: "expense" as const,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
        },
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.reason, "income");
    assert.equal(d.suggested?.id, "sal");
  });

  it("two open incomes ask for confirmation instead of guessing", () => {
    const d = decideBankSyncMatch(
      { amount: 3100, date: "2026-12-05", description: "PAGAMENTO SALARIO", direction: "credit" },
      [
        {
          id: "a",
          name: "Salário mensal",
          amount: 3000,
          kind: "income" as const,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
        },
        {
          id: "b",
          name: "Salário mensal B",
          amount: 3200,
          kind: "income" as const,
          dueDate: "2026-12-06",
          purchaseDate: "2026-12-06",
        },
      ],
    );
    assert.equal(d.automatic, false);
    assert.equal(d.candidates.length, 2);
  });

  it("credit never settles an expense and debit never settles income", () => {
    const credit = decideBankSyncMatch(
      { amount: 180, date: "2026-12-05", description: "PIX RECEBIDO", direction: "credit" },
      [
        {
          id: "luz",
          name: "Conta de luz",
          amount: 180,
          kind: "expense" as const,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
        },
      ],
    );
    assert.equal(credit.candidates.length, 0);
    const debit = decideBankSyncMatch(
      { amount: 5000, date: "2026-12-05", description: "PAGAMENTO", direction: "debit" },
      [
        {
          id: "sal",
          name: "Salário",
          amount: 5000,
          kind: "income" as const,
          dueDate: "2026-12-05",
          purchaseDate: "2026-12-05",
        },
      ],
    );
    assert.equal(debit.automatic, false);
  });

  it("placeholder card amount settles by description with the real amount", () => {
    const d = decideBankSyncMatch(
      {
        amount: 1847.32,
        date: "2026-12-20",
        description: "PAGAMENTO FATURA CARTAO MARIA",
        direction: "debit",
      },
      [
        {
          id: "cartao",
          name: "Cartão Maria",
          amount: 0.01,
          kind: "invoice" as const,
          dueDate: "2026-12-20",
          purchaseDate: "2026-12-20",
        },
        {
          id: "outro",
          name: "Internet",
          amount: 120,
          kind: "expense" as const,
          dueDate: "2026-12-20",
          purchaseDate: "2026-12-20",
        },
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "cartao");
  });
});

describe("decideBankSyncMatch already baixado", () => {
  it("updates real amount when baixado on the bank debit day", () => {
    const d = decideBankSyncMatch(
      { amount: 38, date: "2026-12-16", description: "PAGTO ELETRON COBRANCA VIA BANCO" },
      [
        {
          ...candidate("tel", "Telefonia", 38, "expense", "2026-12-20"),
          alreadySettled: true,
          settledDate: "2026-12-16",
        },
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "tel");
  });

  it("placeholder card invoices ask which card", () => {
    const d = decideBankSyncMatch(
      { amount: 400, date: "2026-12-15", description: "Pagamento de fatura" },
      [
        {
          ...candidate("maria", "Cartão Maria", 1, "invoice", "2026-12-20"),
          alreadySettled: true,
          settledDate: "2026-12-21",
        },
        {
          ...candidate("joao", "Cartão principal", 1, "invoice", "2026-12-24"),
          alreadySettled: true,
          settledDate: "2026-12-21",
        },
      ],
    );
    assert.equal(d.automatic, false);
    assert.equal(d.candidates.length, 2);
  });

  it("bill paid well before the due date links to that month", () => {
    const d = decideBankSyncMatch(
      {
        amount: 215.5,
        date: "2026-11-28",
        description: "PIX COMPANHIA DE LUZ",
      },
      [candidate("luz-dez", "Conta de luz", 240, "expense", "2026-12-20")],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "luz-dez");
  });

  it("previous month already baixado does not steal the early payment", () => {
    const d = decideBankSyncMatch(
      {
        amount: 215.5,
        date: "2026-11-28",
        description: "PIX COMPANHIA DE LUZ",
      },
      [
        {
          ...candidate("luz-nov", "Conta de luz", 240, "expense", "2026-11-20"),
          alreadySettled: true,
          settledDate: "2026-11-07",
        },
        {
          ...candidate("luz-dez", "Conta de luz", 240, "expense", "2026-12-20"),
          alreadySettled: true,
          settledDate: "2026-11-28",
        },
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "luz-dez");
  });

  it("payment more than 10 days after the due date still does not link alone", () => {
    const d = decideBankSyncMatch(
      { amount: 215.5, date: "2026-12-05", description: "PIX COMPANHIA DE LUZ" },
      [candidate("luz-nov", "Conta de luz", 240, "expense", "2026-11-20")],
    );
    assert.equal(d.status, "none");
    assert.equal(d.candidates.length, 0);
  });

  it("early payment is in window via settledDate", () => {
    const d = decideBankSyncMatch(
      { amount: 1200, date: "2026-11-28", description: "PIX ENVIADO JOAO SILVA" },
      [
        {
          ...candidate("aluguel-dez", "Aluguel", 1200, "expense", "2026-12-20"),
          alreadySettled: true,
          settledDate: "2026-11-28",
        },
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "aluguel-dez");
  });
});

describe("card bill payments (partial and advance)", () => {
  const invoice = (id: string, dueDate: string, extra: Record<string, unknown> = {}) => ({
    ...candidate(id, "Cartão principal", 1, "invoice", dueDate),
    ...extra,
  });

  it("advance after the previous due date goes to the next cycle, not a new expense", () => {
    const d = decideBankSyncMatch(
      { amount: 300, date: "2026-12-22", description: "Pagamento de fatura (Banco Alfa)" },
      [
        invoice("dec", "2026-12-20", {
          alreadySettled: true,
          settledDate: "2026-12-15",
          settledAmount: 900,
        }),
        invoice("jan", "2027-01-20"),
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "jan");
    assert.equal(d.reason, "invoice");
  });

  it("a further payment before the due date accumulates on the same bill", () => {
    const d = decideBankSyncMatch(
      { amount: 250, date: "2026-12-18", description: "Pagamento de fatura" },
      [
        invoice("dec", "2026-12-20", {
          alreadySettled: true,
          settledDate: "2026-12-10",
          settledAmount: 400,
        }),
        invoice("jan", "2027-01-20"),
      ],
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "dec");
  });

  it("late unpaid bill wins over the next cycle", () => {
    const d = decideBankSyncMatch(
      { amount: 900, date: "2026-12-22", description: "Pagamento de fatura" },
      [invoice("dec", "2026-12-20"), invoice("jan", "2027-01-20")],
    );
    assert.equal(d.suggested?.id, "dec");
  });

  it("distinct cards ask unless the institution identifies one", () => {
    const candidates = [
      candidate("a", "Cartão Banco Alfa", 1, "invoice", "2026-12-20"),
      candidate("b", "Cartão Banco Beta", 1, "invoice", "2026-12-20"),
    ];
    const ambiguous = decideBankSyncMatch(
      { amount: 300, date: "2026-12-15", description: "Pagamento de fatura" },
      candidates,
    );
    assert.equal(ambiguous.automatic, false);
    const identified = decideBankSyncMatch(
      {
        amount: 300,
        date: "2026-12-15",
        description: "Pagamento de fatura",
        sourceBank: "Banco Beta",
      },
      candidates,
    );
    assert.equal(identified.automatic, true);
    assert.equal(identified.suggested?.id, "b");
  });

  it("person-named cards are identified by their account institution", () => {
    const candidates = [
      {
        ...candidate("a", "Cartão Maria", 1, "invoice", "2026-12-20"),
        identityNames: ["Banco Alfa"],
      },
      {
        ...candidate("b", "Cartão João", 1, "invoice", "2026-12-20"),
        identityNames: ["Banco Beta"],
      },
    ];
    const d = decideBankSyncMatch(
      { amount: 300, date: "2026-12-15", description: "Pagamento de fatura (Banco Alfa)" },
      candidates,
    );
    assert.equal(d.automatic, true);
    assert.equal(d.suggested?.id, "a");
  });

  it("generic learned bill payment never settles the other person's card", () => {
    const candidates = [
      {
        ...candidate("a", "Cartão Maria", 1, "invoice", "2026-12-20"),
        identityNames: ["Banco Alfa"],
      },
      {
        ...candidate("b", "Cartão João", 1, "invoice", "2026-12-20"),
        identityNames: ["Banco Alfa"],
      },
    ];
    const generic = decideBankSyncMatch(
      {
        amount: 400,
        date: "2026-12-15",
        description: "Pagamento de fatura",
        sourceBank: "Banco Alfa",
      },
      candidates,
      "Cartão Maria",
    );
    assert.equal(generic.automatic, false);
    assert.equal(generic.status, "multiple");
    const identified = decideBankSyncMatch(
      {
        amount: 400,
        date: "2026-12-15",
        description: "Pagamento de fatura (Banco Beta)",
        sourceBank: "Banco Beta",
      },
      [
        { ...candidates[0], identityNames: ["Banco Beta"] },
        { ...candidates[1], identityNames: ["Banco Alfa"] },
      ],
      "Cartão Maria",
    );
    assert.equal(identified.automatic, true);
    assert.equal(identified.suggested?.id, "a");
  });

  it("settled bill never competes for an ordinary expense", () => {
    const d = decideBankSyncMatch({ amount: 900, date: "2026-12-22", description: "MERCADO" }, [
      invoice("dec", "2026-12-20", {
        alreadySettled: true,
        settledDate: "2026-12-15",
        settledAmount: 900,
      }),
    ]);
    assert.equal(d.status, "none");
  });
});

describe("income schedule expected dates", () => {
  const base = {
    id: "s1",
    name: "Salário",
    kind: "salary" as const,
    ruleType: "fixed_days" as const,
    days: [5, 20],
    months: [],
    expectedAmount: 3000,
    personId: null,
  };
  it("fixed days 5 and 20 every month", () => {
    assert.deepEqual(incomeScheduleExpectedDates(base, "2026-12-01", "2027-01-31"), [
      "2026-12-05",
      "2026-12-20",
      "2027-01-05",
      "2027-01-20",
    ]);
  });
  it("fifth business day skips weekends", () => {
    assert.deepEqual(
      incomeScheduleExpectedDates(
        { ...base, ruleType: "business_day", days: [5] },
        "2027-01-01",
        "2027-01-31",
      ),
      ["2027-01-07"],
    );
  });
  it("thirteenth only in its parcel months, day clamped to month end", () => {
    assert.deepEqual(
      incomeScheduleExpectedDates(
        { ...base, kind: "thirteenth", days: [30], months: [11, 12] },
        "2026-10-01",
        "2027-02-28",
      ),
      ["2026-11-30", "2026-12-30"],
    );
    assert.deepEqual(
      incomeScheduleExpectedDates({ ...base, days: [31] }, "2027-02-01", "2027-02-28"),
      ["2027-02-28"],
    );
  });
});

describe("own-account transfers are neutral", () => {
  it("own transfer is detected by owner name in the description", () => {
    assert.equal(
      isOwnBankTransfer(
        {
          description: "Transferência enviada pelo Pix João Silva",
          direction: "debit",
        },
        ["João", "Maria"],
      ),
      true,
    );
    assert.equal(
      isOwnBankTransfer(
        { description: "Transferência enviada pelo Pix Ana Souza", direction: "debit" },
        ["João", "Maria"],
      ),
      false,
    );
  });

  it("same-holder wording variants and account holder are own, other people are not", () => {
    const owners = ["João"];
    for (const description of [
      "Transferência Pix enviada - João Silva",
      "PIX DES: JOAO SILVA",
      "TED - João S Silva",
      "Transferência recebida - João Silva",
    ]) {
      assert.equal(
        isOwnBankTransfer({ description, direction: "debit" }, owners),
        true,
        description,
      );
    }
    assert.equal(
      isOwnBankTransfer(
        { description: "Transferência Pix enviada - Ana Souza", direction: "debit" },
        owners,
      ),
      false,
    );
    // Counterparty equal to the connected account holder: same titularity
    // even when that full name is not a registered person.
    assert.equal(
      isOwnBankTransfer({
        description: "PIX ENVIADO",
        direction: "debit",
        accountOwner: "João Silva Santos",
        receiver: { name: "João S Santos" },
      }),
      true,
    );
    assert.equal(
      isOwnBankTransfer({
        description: "PIX ENVIADO",
        direction: "debit",
        accountOwner: "João Silva Santos",
        receiver: { name: "Ana Souza" },
      }),
      false,
    );
  });

  it("numeric document numbers from the provider do not crash the sync", () => {
    // Provider JSON can carry documentNumber as a number; the runtime
    // guard must coerce it instead of throwing on .replace.
    const movement = {
      description: "PIX ENVIADO",
      direction: "debit" as const,
      payer: { name: null, documentNumber: 12345678901 },
      receiver: { name: null, documentNumber: 12345678901 },
    };
    assert.equal(
      isOwnBankTransfer(movement as unknown as Parameters<typeof isOwnBankTransfer>[0]),
      true,
    );
  });

  it("payer equal to receiver in payment data is own, even without owner names", () => {
    assert.equal(
      isOwnBankTransfer({
        description: "TED ENVIADA",
        direction: "debit",
        payer: { name: "João Silva", documentNumber: "***.123.456-**" },
        receiver: { name: "João Silva", documentNumber: "***.123.456-**" },
      }),
      true,
    );
    assert.equal(
      isOwnBankTransfer({
        description: "TED ENVIADA",
        direction: "debit",
        payer: { name: "João Silva" },
        receiver: { name: "Ana Souza" },
      }),
      false,
    );
  });

  it("both legs between connected accounts are neutral, salary is not paired away", () => {
    const ids = neutralOwnTransferIds(
      [
        {
          externalId: "out",
          amount: 70,
          date: "2026-12-06",
          description: "Transferência enviada pelo Pix João Silva",
          direction: "debit",
        },
        {
          externalId: "in",
          amount: 70,
          date: "2026-12-06",
          description: "Transferência recebida pelo Pix João Silva",
          direction: "credit",
        },
        {
          externalId: "salary",
          amount: 3000,
          date: "2026-12-05",
          description: "CREDITO SALARIO",
          direction: "credit",
        },
        {
          externalId: "rent",
          amount: 3000,
          date: "2026-12-05",
          description: "Transferência enviada pelo Pix Imobiliaria Central",
          direction: "debit",
        },
      ],
      ["João"],
    );
    assert.deepEqual([...ids].sort(), ["in", "out"]);
  });
});

describe("selectBankSyncAccountId", () => {
  const accounts = [
    { id: "joao", name: "Banco Alfa João" },
    { id: "maria", name: "Banco Alfa Maria" },
    { id: "beta", name: "Banco Beta João" },
  ];

  it("same bank, different people: the entry person picks the account", () => {
    assert.equal(selectBankSyncAccountId(accounts, "Banco Alfa", "Maria Souza"), "maria");
    assert.equal(selectBankSyncAccountId(accounts, "Banco Alfa", "João Silva"), "joao");
  });

  it("same bank without a distinguishing person does not guess", () => {
    assert.equal(selectBankSyncAccountId(accounts, "Banco Alfa"), null);
    assert.equal(selectBankSyncAccountId(accounts, "Banco Alfa", "Ana Souza"), null);
  });

  it("single account at the institution still resolves, aggregator never does", () => {
    assert.equal(selectBankSyncAccountId(accounts, "Banco Beta"), "beta");
    assert.equal(selectBankSyncAccountId(accounts, "MeuPluggy", "Maria Souza"), undefined);
  });

  it("only the owner's same-bank account exists: the other person gets her own created", () => {
    const onlyOwner = [{ id: "joao", name: "Banco Alfa" }];
    // The data owner's account is named by the bank alone and resolves for him.
    assert.equal(
      selectBankSyncAccountId(onlyOwner, "Banco Alfa", "João Silva", { personIsAdmin: true }),
      "joao",
    );
    // For Maria that same account is the other person's: undefined lets the
    // caller create "Banco Alfa Maria" instead of settling onto his account.
    assert.equal(
      selectBankSyncAccountId(onlyOwner, "Banco Alfa", "Maria Souza", { personIsAdmin: false }),
      undefined,
    );
  });
});

describe("recurringCardSubscriptionIds", () => {
  const expense = (
    id: string,
    description: string,
    amount: number,
    cycleMonth: string,
    extra: Partial<{
      accountKey: string;
      installmentNumber: number | null;
      totalInstallments: number | null;
    }> = {},
  ) => ({
    id,
    accountKey: "card-a",
    description,
    amount,
    cycleMonth,
    installmentNumber: null,
    totalInstallments: null,
    ...extra,
  });

  it("marks the same establishment and amount in distinct bill cycles", () => {
    const ids = recurringCardSubscriptionIds([
      expense("jan", "STREAMING EXEMPLO", 29.9, "2026-01"),
      expense("feb", "STREAMING EXEMPLO", 29.9, "2026-02"),
      expense("once", "LIVRARIA EXEMPLO", 29.9, "2026-02"),
    ]);
    assert.deepEqual([...ids].sort(), ["feb", "jan"]);
  });

  it("never marks installment purchases, even with equal parcels", () => {
    const ids = recurringCardSubscriptionIds([
      expense("p1", "LOJA EXEMPLO", 100, "2026-01", {
        installmentNumber: 1,
        totalInstallments: 3,
      }),
      expense("p2", "LOJA EXEMPLO", 100, "2026-02", {
        installmentNumber: 2,
        totalInstallments: 3,
      }),
    ]);
    assert.equal(ids.size, 0);
  });

  it("does not mark repeated purchases with different amounts or in one cycle", () => {
    const ids = recurringCardSubscriptionIds([
      expense("a", "MERCADO EXEMPLO", 80, "2026-01"),
      expense("b", "MERCADO EXEMPLO", 95.5, "2026-02"),
      expense("c", "PADARIA EXEMPLO", 20, "2026-02"),
      expense("d", "PADARIA EXEMPLO", 20, "2026-02"),
    ]);
    assert.equal(ids.size, 0);
  });

  it("matches establishment wording variants and ignores document numbers", () => {
    const ids = recurringCardSubscriptionIds([
      expense("a", "COMPRA CARTAO VISA - MUSICA EXEMPLO - DOCTO: 123456", 19.9, "2026-01"),
      expense("b", "MUSICA EXEMPLO LTDA CIDADE - DOCTO: 789", 19.9, "2026-02"),
    ]);
    assert.deepEqual([...ids].sort(), ["a", "b"]);
  });

  it("does not cross cards and ignores generic-only descriptions", () => {
    const ids = recurringCardSubscriptionIds([
      expense("a", "STREAMING EXEMPLO", 29.9, "2026-01"),
      expense("b", "STREAMING EXEMPLO", 29.9, "2026-02", { accountKey: "card-b" }),
      expense("c", "COMPRA CARTAO", 29.9, "2026-01"),
      expense("d", "COMPRA CARTAO", 29.9, "2026-02"),
    ]);
    assert.equal(ids.size, 0);
  });
});

describe("suggestBankEntryName", () => {
  it("suggests the self-explanatory establishment type", () => {
    const cases: Array<[string, string]> = [
      ["COMPRA CARTAO - PANIFICADORA EXEMPLO - DOCTO: 000001", "Padaria"],
      ["Pix enviado - Padaria Exemplo", "Padaria"],
      ["COMPRA DEBITO CONFEITARIA EXEMPLO", "Padaria"],
      ["COMPRA CARTAO SUPERMERCADO EXEMPLO", "Mercado"],
      ["COMPRA CARTAO MERCADO EXEMPLO", "Mercado"],
      ["COMPRA CARTAO FARMACIA EXEMPLO", "Farmácia"],
      ["COMPRA CARTAO DROGARIA EXEMPLO", "Farmácia"],
      ["COMPRA CARTAO POSTO DE COMBUSTIVEIS EXEMPLO", "Posto"],
      ["COMPRA CARTAO AUTOPOSTO EXEMPLO", "Posto"],
      ["COMPRA CARTAO RESTAURANTE EXEMPLO", "Restaurante"],
      ["COMPRA CARTAO LANCHONETE EXEMPLO", "Lanchonete"],
      ["COMPRA CARTAO PIZZARIA EXEMPLO", "Pizzaria"],
      ["COMPRA CARTAO ACOUGUE EXEMPLO", "Açougue"],
      ["COMPRA CARTAO PET SHOP EXEMPLO", "Pet shop"],
      ["DEBITO ACADEMIA EXEMPLO", "Academia"],
      ["COMPRA CARTAO ESTACIONAMENTO EXEMPLO", "Estacionamento"],
      ["DEBITO PEDAGIO EXEMPLO", "Pedágio"],
    ];
    for (const [description, name] of cases) {
      assert.equal(suggestBankEntryName(description)?.name, name, description);
    }
    assert.deepEqual(suggestBankEntryName("PANIFICADORA EXEMPLO")?.parentCategoryNames, [
      "Alimentação",
    ]);
  });

  it("never invents from a proper name or an ambiguous word", () => {
    for (const description of [
      "COMPRA CARTAO - LOJA EXEMPLO",
      "Pix enviado - Maria Exemplo",
      "COMPRA CARTAO MERCADO LIVRE",
      "COMPRA CARTAO POSTO DE SAUDE EXEMPLO",
      "COMPRA CARTAO POSTO EXEMPLO",
      "PAGAMENTO FATURA CARTAO",
      "COMPRA CARTAO LOJA EXEMPLO",
      "COMPRA CARTAO BARRA EXEMPLO",
      "Pix enviado - Exemplo Servicos",
    ]) {
      assert.equal(suggestBankEntryName(description), null, description);
    }
  });

  it("covers explicit establishment and service types beyond the first examples", () => {
    const cases: Array<[string, string]> = [
      ["COMPRA CARTAO MERCEARIA EXEMPLO", "Mercearia"],
      ["COMPRA CARTAO HORTIFRUTI EXEMPLO", "Mercearia"],
      ["COMPRA CARTAO HAMBURGUERIA EXEMPLO", "Hamburgueria"],
      ["COMPRA CARTAO CLINICA EXEMPLO", "Clínica"],
      ["COMPRA CARTAO DENTISTA EXEMPLO", "Dentista"],
      ["COMPRA CARTAO VETERINARIA EXEMPLO", "Veterinário"],
      ["COMPRA CARTAO OTICA EXEMPLO", "Ótica"],
      ["DEBITO PLANO DE SAUDE EXEMPLO", "Plano de saúde"],
      ["COMPRA CARTAO AUTOPECAS EXEMPLO", "Autopeças"],
      ["COMPRA CARTAO LAVA CAR EXEMPLO", "Lava car"],
      ["DEBITO IMOBILIARIA EXEMPLO", "Imobiliária"],
      ["BOLETO CONDOMINIO EXEMPLO", "Condomínio"],
      ["COMPRA CARTAO MATERIAIS DE CONSTRUCAO EXEMPLO", "Materiais de construção"],
      ["COMPRA CARTAO VESTUARIO EXEMPLO", "Vestuário"],
      ["COMPRA CARTAO PERFUMARIA EXEMPLO", "Perfumaria"],
      ["COMPRA CARTAO INFORMATICA EXEMPLO", "Informática"],
      ["COMPRA CARTAO MOVEIS EXEMPLO", "Móveis"],
      ["BOLETO ESCOLA EXEMPLO", "Escola"],
      ["BOLETO FACULDADE EXEMPLO", "Faculdade"],
      ["COMPRA CARTAO CINEMA EXEMPLO", "Cinema"],
      ["COMPRA CARTAO AGENCIA DE VIAGENS EXEMPLO", "Viagem"],
      ["COMPRA CARTAO SALAO DE BELEZA EXEMPLO", "Salão de beleza"],
      ["COMPRA CARTAO GRAFICA EXEMPLO", "Gráfica"],
      ["DEBITO SEGURO EXEMPLO", "Seguro"],
      ["COMPRA CARTAO BAR EXEMPLO", "Bar"],
    ];
    for (const [description, name] of cases) {
      assert.equal(suggestBankEntryName(description)?.name, name, description);
    }
  });

  it("covers a broad battery of commerce and service types", () => {
    const cases: Array<[string, string]> = [
      ["COMPRA CARTAO ATACADO EXEMPLO", "Atacado"],
      ["COMPRA CARTAO SHOPPING EXEMPLO", "Shopping"],
      ["COMPRA CARTAO ARMARINHO EXEMPLO", "Armarinho"],
      ["COMPRA CARTAO COLCHOES EXEMPLO", "Colchões"],
      ["COMPRA CARTAO TABACARIA EXEMPLO", "Tabacaria"],
      ["COMPRA CARTAO BRECHO EXEMPLO", "Brechó"],
      ["COMPRA CARTAO AGROPECUARIA EXEMPLO", "Agropecuária"],
      ["COMPRA CARTAO CONSULTORIO EXEMPLO", "Consultório"],
      ["COMPRA CARTAO PSICOLOGIA EXEMPLO", "Consultório"],
      ["COMPRA CARTAO MASSAGEM EXEMPLO", "Massagem"],
      ["DEBITO TRANSPORTADORA EXEMPLO", "Transportadora"],
      ["DEBITO AUTOESCOLA EXEMPLO", "Autoescola"],
      ["DEBITO DEDETIZADORA EXEMPLO", "Dedetizadora"],
      ["DEBITO JARDINAGEM EXEMPLO", "Jardinagem"],
      ["DEBITO MONITORAMENTO EXEMPLO", "Segurança"],
      ["BOLETO CRECHE EXEMPLO", "Creche"],
      ["BOLETO REFORCO ESCOLAR EXEMPLO", "Curso"],
      ["COMPRA CARTAO BOLICHE EXEMPLO", "Boliche"],
      ["DEBITO ASSINATURA EXEMPLO", "Assinatura"],
      ["DEBITO CONSORCIO EXEMPLO", "Consórcio"],
      ["COMPRA CARTAO ROTISSERIA EXEMPLO", "Rotisseria"],
      ["COMPRA CARTAO DELIVERY EXEMPLO", "Delivery"],
      ["COMPRA CARTAO CHOPERIA EXEMPLO", "Choperia"],
      ["COMPRA CARTAO PEIXARIA EXEMPLO", "Peixaria"],
      ["COMPRA CARTAO SORVETERIA EXEMPLO", "Sorveteria"],
      ["COMPRA CARTAO CAFETERIA EXEMPLO", "Cafeteria"],
      ["COMPRA CARTAO CHURRASCARIA EXEMPLO", "Churrascaria"],
      ["COMPRA CARTAO BARBEARIA EXEMPLO", "Barbearia"],
      ["COMPRA CARTAO LAVANDERIA EXEMPLO", "Lavanderia"],
      ["COMPRA CARTAO OFICINA EXEMPLO", "Oficina"],
      ["COMPRA CARTAO PAPELARIA EXEMPLO", "Papelaria"],
      ["COMPRA CARTAO LIVRARIA EXEMPLO", "Livraria"],
      ["COMPRA CARTAO FLORICULTURA EXEMPLO", "Floricultura"],
      ["COMPRA CARTAO HOTEL EXEMPLO", "Hotel"],
      ["COMPRA CARTAO JOALHERIA EXEMPLO", "Joalheria"],
      ["COMPRA CARTAO BRINQUEDOS EXEMPLO", "Brinquedos"],
      ["COMPRA CARTAO CONCESSIONARIA EXEMPLO", "Concessionária"],
      ["COMPRA CARTAO BICICLETARIA EXEMPLO", "Bicicletaria"],
      ["COMPRA CARTAO VIDRACARIA EXEMPLO", "Vidraçaria"],
      ["COMPRA CARTAO CHAVEIRO EXEMPLO", "Chaveiro"],
      ["DEBITO CARTORIO EXEMPLO", "Cartório"],
      ["DEBITO ADVOCACIA EXEMPLO", "Advocacia"],
      ["DEBITO CONTABILIDADE EXEMPLO", "Contabilidade"],
    ];
    for (const [description, name] of cases) {
      assert.equal(suggestBankEntryName(description)?.name, name, description);
    }
  });

  it("existing category and subcategory names suggest themselves", () => {
    const categories = ["Alimentação", "Almoço", "Energia e água", "Outras despesas", "Compras"];
    assert.equal(suggestBankEntryName("COMPRA CARTAO ALMOCO EXEMPLO", categories)?.name, "Almoço");
    assert.equal(
      suggestBankEntryName("DEBITO ENERGIA E AGUA EXEMPLO", categories)?.name,
      "Energia e água",
    );
    // System/other buckets and generic operation words never suggest.
    assert.equal(suggestBankEntryName("COMPRA CARTAO OUTRAS DESPESAS", categories), null);
    assert.equal(suggestBankEntryName("COMPRA CARTAO COMPRAS EXEMPLO", categories), null);
    // Without the category registered, the same wording suggests nothing.
    assert.equal(suggestBankEntryName("COMPRA CARTAO ALMOCO EXEMPLO"), null);
  });

  it("the first explicit type word wins", () => {
    assert.equal(suggestBankEntryName("COMPRA CARTAO MERCADO E PADARIA EXEMPLO")?.name, "Mercado");
    assert.equal(suggestBankEntryName("COMPRA CARTAO PADARIA E MERCADO EXEMPLO")?.name, "Padaria");
  });
});
