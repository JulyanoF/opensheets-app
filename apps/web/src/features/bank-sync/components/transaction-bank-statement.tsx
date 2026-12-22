import type { TransactionOutput } from "@openmonetis/validators/transactions";
import { useQuery } from "@tanstack/react-query";
import { Landmark } from "lucide-react";
import { SectionTitle } from "@/features/transactions/components/transaction-details-section";
import { formatCurrency } from "@/lib/money-presentation";
import { bankStatementEntryQueryOptions } from "../bank-sync.queries";

/**
 * Observação do vínculo: como o gasto veio no extrato do banco, para saber
 * com qual movimentação este lançamento foi baixado.
 */
export function TransactionBankStatement({ detail }: { detail: TransactionOutput }) {
  const query = useQuery(bankStatementEntryQueryOptions(detail));
  if (!query.isEnabled) return null;
  const entry = query.data?.entry;
  if (!entry) return null;

  return (
    <section aria-labelledby="transaction-details-extrato" className="grid gap-2">
      <SectionTitle icon={<Landmark />} id="transaction-details-extrato">
        Como veio no extrato
      </SectionTitle>
      <div className="grid min-w-0 gap-1 rounded-xl border p-3 text-sm">
        <p className="wrap-break-word font-medium">{entry.description}</p>
        <p className="text-muted-foreground text-xs">
          {new Date(`${entry.date}T12:00:00`).toLocaleDateString("pt-BR")} ·{" "}
          {formatCurrency(entry.amount)} ·{" "}
          {entry.status === "auto" ? "vinculado automaticamente" : "vínculo confirmado por você"}
        </p>
      </div>
    </section>
  );
}
