import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { syncBank } from "../bank-sync.api";
import { bankSyncKeys, bankSyncQueryOptions } from "../bank-sync.queries";

const staleAfterMs = 6 * 60 * 60 * 1000;

/** Reads the bank statement in the background when the lançamentos screen opens. */
export function BankSyncAuto() {
  const query = useQuery(bankSyncQueryOptions());
  const queryClient = useQueryClient();
  const started = useRef(false);
  const status = query.data;

  useEffect(() => {
    if (started.current || !status?.connected) return;
    const last = status.lastSyncAt ? Date.parse(status.lastSyncAt) : 0;
    if (Date.now() - last < staleAfterMs) return;
    started.current = true;
    syncBank()
      .then(async (result) => {
        await queryClient.invalidateQueries({ queryKey: bankSyncKeys.all });
        if (result.settled > 0) {
          toast.success(`${result.settled} lançamento(s) marcado(s) como pago(s) pelo banco.`);
          await queryClient.invalidateQueries({ queryKey: ["transactions"] });
        }
        if (result.pending > 0) {
          toast.info(
            `${result.pending} pagamento(s) do banco aguardando confirmação em Ajustes → Integrações.`,
          );
        }
      })
      .catch(() => undefined);
  }, [queryClient, status]);

  return null;
}
