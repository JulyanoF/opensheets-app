import type { TransactionOutput } from "@openmonetis/validators/transactions";
import { useQuery } from "@tanstack/react-query";
import { CreditCard, Repeat } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SectionTitle } from "@/features/transactions/components/transaction-details-section";
import { formatCurrency } from "@/lib/money-presentation";
import { bankCardBillQueryOptions } from "../bank-sync.queries";

/**
 * Gastos da fatura dentro do lançamento do cartão,
 * não na tela de Integrações. Só aparece em lançamento de fatura de cartão.
 */
export function TransactionCardBill({ detail }: { detail: TransactionOutput }) {
  const query = useQuery(bankCardBillQueryOptions(detail));
  if (!query.isEnabled) return null;
  const bill = query.data?.bill;

  return (
    <section aria-labelledby="transaction-details-gastos-da-fatura" className="grid gap-2">
      <SectionTitle icon={<CreditCard />} id="transaction-details-gastos-da-fatura">
        Gastos da fatura
      </SectionTitle>
      <div className="grid min-w-0 gap-2 rounded-xl border p-3">
        {query.isPending ? (
          <p className="text-muted-foreground text-sm">Carregando os gastos da fatura…</p>
        ) : query.isError ? (
          <p className="text-muted-foreground text-sm">
            Não foi possível carregar os gastos da fatura agora.
          </p>
        ) : bill ? (
          <div className="grid min-w-0 gap-2">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
              <p className="min-w-0 font-medium text-sm">
                {bill.cardName}
                {bill.dueDate
                  ? ` · fatura vence ${new Date(`${bill.dueDate}T12:00:00`).toLocaleDateString("pt-BR")}`
                  : " · fatura atual"}
              </p>
              <p className="shrink-0 font-medium text-sm">{formatCurrency(bill.total)}</p>
            </div>
            <div className="grid min-w-0 gap-1">
              {bill.expenses.map((expense) => (
                <div
                  key={expense.id}
                  className="flex min-w-0 items-baseline justify-between gap-3 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate">{expense.description}</span>
                      {expense.recurringSubscription ? (
                        <Badge className="shrink-0" variant="secondary">
                          <Repeat aria-hidden="true" />
                          Assinatura
                        </Badge>
                      ) : null}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {new Date(`${expense.date}T12:00:00`).toLocaleDateString("pt-BR")}
                      {expense.installmentNumber && expense.totalInstallments
                        ? ` · parcela ${expense.installmentNumber}/${expense.totalInstallments}`
                        : ""}
                      {expense.status === "pending" ? " · em aberto" : ""}
                    </span>
                  </span>
                  <span className="shrink-0">{formatCurrency(expense.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Nenhum gasto desta fatura encontrado ainda. Leia o extrato em Ajustes → Integrações →
            Banco conectado para trazer as compras do cartão.
          </p>
        )}
      </div>
    </section>
  );
}
