import type { BankSyncMatch } from "@openmonetis/validators/bank-sync";
import { useQuery } from "@tanstack/react-query";
import { Landmark, LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SettingsSection } from "@/components/settings-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/money-presentation";
import {
  useConfirmBankSyncMatchMutation,
  useConnectBankSyncMutation,
  useDisconnectBankSyncMutation,
  useIgnoreBankSyncMatchMutation,
  useSyncBankMutation,
} from "../bank-sync.mutations";
import { bankSyncMatchOptionsQueryOptions, bankSyncQueryOptions } from "../bank-sync.queries";

export function BankSyncSettings() {
  const query = useQuery(bankSyncQueryOptions());
  const connect = useConnectBankSyncMutation();
  const sync = useSyncBankMutation();
  const confirm = useConfirmBankSyncMatchMutation();
  const ignore = useIgnoreBankSyncMatchMutation();
  const disconnect = useDisconnectBankSyncMutation();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [itemIds, setItemIds] = useState("");
  const [month, setMonth] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() - 1);
    return date.toISOString().slice(0, 7);
  });
  const status = query.data;

  async function run(action: () => Promise<unknown>, success: string) {
    try {
      await action();
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível concluir.");
    }
  }

  return (
    <SettingsSection
      icon={Landmark}
      title="Banco conectado"
      description="Você paga no banco e o lançamento é marcado como pago aqui, sem custo, pela leitura do extrato (Meu Pluggy / Open Finance). Só leitura: nada é pago por aqui."
    >
      <div className="grid gap-4">
        {status?.connected ? (
          <>
            <p className="text-sm">
              {status.itemCount} banco(s) conectado(s).
              {status.lastSyncAt
                ? ` Última leitura: ${new Date(status.lastSyncAt).toLocaleString("pt-BR")}.`
                : ""}
            </p>
            {status.lastError ? (
              <p className="text-destructive text-sm">{status.lastError}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={sync.isPending}
                onClick={() =>
                  run(async () => {
                    const result = (await sync.mutateAsync(undefined)) as {
                      settled: number;
                      pending: number;
                    };
                    toast.success(
                      `${result.settled} lançamento(s) marcado(s) como pago(s)` +
                        (result.pending ? `, ${result.pending} aguardando confirmação.` : "."),
                    );
                  }, "Leitura concluída.")
                }
              >
                {sync.isPending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
                Ler extrato agora
              </Button>
              <Button
                variant="outline"
                disabled={disconnect.isPending}
                onClick={() => run(() => disconnect.mutateAsync(undefined), "Banco desconectado.")}
              >
                Desconectar
              </Button>
            </div>
            <div className="grid gap-2 rounded-lg border p-3">
              <Label htmlFor="bank-sync-month">Reprocessar um mês</Label>
              <p className="text-muted-foreground text-sm">
                Marca um mês e lê o extrato dele de novo, atualizando os valores reais daquele mês.
                Depois disso, a leitura normal continua sozinha.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="bank-sync-month"
                  type="month"
                  value={month}
                  max={new Date().toISOString().slice(0, 7)}
                  onChange={(event) => setMonth(event.target.value)}
                  className="sm:w-44"
                />
                <Button
                  variant="outline"
                  disabled={sync.isPending || !month}
                  onClick={() =>
                    run(async () => {
                      const result = (await sync.mutateAsync(month)) as {
                        settled: number;
                        pending: number;
                      };
                      toast.success(
                        `${result.settled} lançamento(s) do mês marcado(s) como pago(s)` +
                          (result.pending ? `, ${result.pending} aguardando confirmação.` : "."),
                      );
                    }, "Mês reprocessado.")
                  }
                >
                  {sync.isPending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
                  Ler mês selecionado
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground text-sm">
              <li>
                Em <strong>meu.pluggy.ai</strong>, crie a conta gratuita e conecte seus bancos
                (Next, Nubank, Mercado Pago, PicPay ou Neon) pelo Open Finance. É tudo por lá: não
                precisa do dashboard da Pluggy nem liberar modo produção.
              </li>
              <li>
                Ainda no <strong>Meu Pluggy</strong>, abra o menu do seu perfil e entre em{" "}
                <strong>Acesso via API</strong> para pegar o Client ID, o Client Secret e o item ID
                de cada banco conectado.
              </li>
              <li>
                Cole abaixo o Client ID, o Client Secret e os item IDs. Os três ficam cifrados no
                banco de dados e nunca voltam para a tela.
              </li>
            </ol>
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="bank-sync-client-id">Client ID</Label>
                <Input
                  id="bank-sync-client-id"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="bank-sync-client-secret">Client Secret</Label>
                <Input
                  id="bank-sync-client-secret"
                  type="password"
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="bank-sync-item-ids">Item IDs (um por linha)</Label>
                <Input
                  id="bank-sync-item-ids"
                  value={itemIds}
                  onChange={(event) => setItemIds(event.target.value)}
                  placeholder="cole os IDs separados por vírgula"
                  autoComplete="off"
                />
              </div>
              <Button
                disabled={connect.isPending || !clientId || !clientSecret || !itemIds}
                onClick={() =>
                  run(
                    () =>
                      connect.mutateAsync({
                        clientId: clientId.trim(),
                        clientSecret: clientSecret.trim(),
                        itemIds: itemIds
                          .split(/[\s,]+/)
                          .map((value) => value.trim())
                          .filter(Boolean),
                      }),
                    "Banco conectado e extrato lido.",
                  )
                }
              >
                {connect.isPending ? <LoaderCircle className="animate-spin" /> : null}
                Conectar e ler extrato
              </Button>
            </div>
          </>
        )}

        {status?.pending.length ? (
          <div className="grid gap-3">
            <h3 className="font-medium text-sm">Pagamentos aguardando confirmação</h3>
            {status.pending.map((match) => (
              <PendingMatch
                key={match.id}
                match={match}
                confirming={confirm.isPending}
                ignoring={ignore.isPending}
                onConfirm={(candidateId) =>
                  run(
                    () => confirm.mutateAsync({ id: match.id, candidateId }),
                    "Lançamento marcado como pago.",
                  )
                }
                onIgnore={() => run(() => ignore.mutateAsync(match.id), "Pagamento ignorado.")}
              />
            ))}
          </div>
        ) : null}

        {status?.recent.length ? (
          <div className="grid gap-1">
            <h3 className="font-medium text-sm">Marcados como pagos pelo banco</h3>
            {status.recent.map((match) => (
              <p key={match.id} className="text-muted-foreground text-sm">
                {match.matchedName ?? match.description} — {formatCurrency(match.amount)} em{" "}
                {new Date(`${match.date}T12:00:00`).toLocaleDateString("pt-BR")}
              </p>
            ))}
          </div>
        ) : null}

        {status?.cardBills.length ? (
          <div className="grid gap-3">
            <h3 className="font-medium text-sm">Gastos do cartão</h3>
            {status.cardBills.map((bill) => (
              <div
                key={`${bill.cardName}-${bill.billKey}`}
                className="grid min-w-0 gap-2 rounded-lg border p-3"
              >
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium text-sm">
                    {bill.cardName}
                    {bill.dueDate
                      ? ` · fatura vence ${new Date(`${bill.dueDate}T12:00:00`).toLocaleDateString("pt-BR")}`
                      : " · fatura atual"}
                  </p>
                  <p className="font-medium text-sm">{formatCurrency(bill.total)}</p>
                </div>
                <div className="grid min-w-0 gap-1">
                  {bill.expenses.map((expense) => (
                    <div
                      key={expense.id}
                      className="flex min-w-0 items-baseline justify-between gap-3 text-sm"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{expense.description}</span>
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
            ))}
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function PendingMatch({
  match,
  confirming,
  ignoring,
  onConfirm,
  onIgnore,
}: {
  match: BankSyncMatch;
  confirming: boolean;
  ignoring: boolean;
  onConfirm: (candidateId: string) => void;
  onIgnore: () => void;
}) {
  const [choosingOther, setChoosingOther] = useState(false);
  const [search, setSearch] = useState("");
  const optionsQuery = useQuery(bankSyncMatchOptionsQueryOptions(match.id, search, choosingOther));
  const options = optionsQuery.data?.options ?? [];

  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <p className="text-sm">
        <strong>{formatCurrency(match.amount)}</strong> em{" "}
        {new Date(`${match.date}T12:00:00`).toLocaleDateString("pt-BR")} — {match.description}
      </p>
      <p className="text-muted-foreground text-sm">Qual lançamento foi esse pagamento?</p>
      <div className="flex flex-wrap gap-2">
        {match.candidates.map((candidate) => (
          <Button
            key={candidate.id}
            size="sm"
            disabled={confirming}
            onClick={() => onConfirm(candidate.id)}
          >
            {candidate.name}
          </Button>
        ))}
        <Button
          size="sm"
          variant="outline"
          aria-expanded={choosingOther}
          onClick={() => setChoosingOther((value) => !value)}
        >
          Escolher outro lançamento
        </Button>
        <Button size="sm" variant="outline" disabled={ignoring} onClick={onIgnore}>
          Nenhum desses
        </Button>
      </div>
      {choosingOther ? (
        <div className="grid gap-2">
          <Label htmlFor={`bank-sync-other-${match.id}`}>Buscar lançamento existente</Label>
          <Input
            id={`bank-sync-other-${match.id}`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Digite o nome do lançamento"
            autoComplete="off"
          />
          {optionsQuery.isPending ? (
            <p className="text-muted-foreground text-sm">Buscando lançamentos…</p>
          ) : optionsQuery.isError ? (
            <p className="text-destructive text-sm">Não foi possível buscar os lançamentos.</p>
          ) : options.length ? (
            <div className="grid max-h-64 gap-1 overflow-y-auto">
              {options.map((option) => (
                <Button
                  key={option.id}
                  variant="outline"
                  disabled={confirming}
                  className="h-auto justify-start whitespace-normal py-2 text-left"
                  onClick={() => onConfirm(option.id)}
                >
                  <span>
                    {option.name} — {formatCurrency(option.amount)}
                    {option.dueDate
                      ? ` · vence ${new Date(`${option.dueDate}T12:00:00`).toLocaleDateString("pt-BR")}`
                      : ""}
                  </span>
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              Nenhum lançamento existente encontrado com esse nome.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
