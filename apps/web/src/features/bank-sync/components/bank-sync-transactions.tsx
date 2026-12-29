import type { BankSyncMatch } from "@openmonetis/validators/bank-sync";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Landmark, LoaderCircle, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatCurrency } from "@/lib/money-presentation";
import { cn } from "@/lib/utils";
import {
  useConfirmBankSyncMatchMutation,
  useIgnoreBankSyncMatchMutation,
  useNameBankSyncMatchMutation,
  useOneOffBankSyncMatchMutation,
  useSyncBankMutation,
} from "../bank-sync.mutations";
import {
  bankSyncKeys,
  bankSyncMatchOptionsQueryOptions,
  bankSyncQueryOptions,
} from "../bank-sync.queries";
import { OwnTransfersPrompt } from "./own-transfers-visibility";

/**
 * Sincronização do extrato na página de Lançamentos: ler agora, ler um mês
 * e resolver os pendentes de aprovação sem ir às Integrações (que ficam só
 * para configurar a conexão).
 */
export function BankSyncTransactionsButton() {
  const query = useQuery(bankSyncQueryOptions());
  const queryClient = useQueryClient();
  const sync = useSyncBankMutation();
  const confirm = useConfirmBankSyncMatchMutation();
  const ignore = useIgnoreBankSyncMatchMutation();
  const nameMatch = useNameBankSyncMatchMutation();
  const oneOff = useOneOffBankSyncMatchMutation();
  const [open, setOpen] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(true);
  const [month, setMonth] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() - 1);
    return date.toISOString().slice(0, 7);
  });
  const status = query.data;
  const pendingCount = status?.pending.length ?? 0;
  // Own-account transfers waiting on the first show/hide choice count as
  // pendentes on the button, so the question is not missed.
  const ownTransfersAwaitingChoice =
    status?.ownTransfersVisibility === null ? (status?.ownTransfersPendingCount ?? 0) : 0;
  const badgeCount = pendingCount + ownTransfersAwaitingChoice;

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    // Opening the sync screen can resolve old "Nenhum desses" movements
    // into lançamentos on the server; refresh the list behind the dialog.
    // Status itself is cached for a minute for the auto-sync check, so
    // opening the dialog forces the fresh pending list.
    if (nextOpen) {
      void queryClient.invalidateQueries({ queryKey: bankSyncKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
    }
  }

  async function run(action: () => Promise<unknown>, success: string) {
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível concluir.");
    }
  }

  function syncNow(selectedMonth?: string) {
    return run(
      async () => {
        const result = (await sync.mutateAsync(selectedMonth)) as {
          settled: number;
          pending: number;
        };
        toast.success(
          `${result.settled} lançamento(s) marcado(s) como pago(s)` +
            (result.pending ? `, ${result.pending} aguardando confirmação.` : "."),
        );
        if (result.pending) setPendingOpen(true);
      },
      selectedMonth ? "Mês reprocessado." : "Leitura concluída.",
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-h-11 rounded-full px-4"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <RefreshCw aria-hidden="true" />
        Sincronizar extrato
        {badgeCount ? (
          <span className="rounded-full bg-brand px-2 py-0.5 text-brand-foreground text-xs">
            {badgeCount} pendente{badgeCount > 1 ? "s" : ""}
          </span>
        ) : null}
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-h-[calc(100svh-1rem)] overflow-y-auto p-4 sm:max-w-2xl sm:p-6 [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Landmark aria-hidden="true" className="size-5" />
              Sincronizar extrato
            </DialogTitle>
            <DialogDescription>
              Leia o extrato agora ou de um mês marcado e confirme aqui os pagamentos pendentes.
            </DialogDescription>
          </DialogHeader>
          {query.isPending ? (
            <p className="text-muted-foreground text-sm">Carregando a conexão do banco…</p>
          ) : !status?.connected ? (
            <div className="grid gap-3">
              <p className="text-sm">
                Nenhum banco conectado ainda. A conexão é configurada uma vez em Ajustes →
                Integrações.
              </p>
              <Button asChild variant="outline">
                <Link to="/settings" search={{ tab: "integrations" }}>
                  Configurar em Integrações
                </Link>
              </Button>
            </div>
          ) : (
            <div className="grid gap-4">
              <p className="text-sm">
                {status.itemCount} banco(s) conectado(s).
                {status.lastSyncAt
                  ? ` Última leitura: ${new Date(status.lastSyncAt).toLocaleString("pt-BR")}.`
                  : ""}
              </p>
              {status.lastError ? (
                <p className="text-destructive text-sm">{status.lastError}</p>
              ) : null}
              <Button disabled={sync.isPending} onClick={() => syncNow()} className="min-h-11">
                {sync.isPending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
                Ler extrato agora
              </Button>
              <div className="grid gap-2 rounded-lg border p-3">
                <Label htmlFor="bank-sync-transactions-month">Ler por período (um mês)</Label>
                <p className="text-muted-foreground text-sm">
                  Marca um mês e lê o extrato dele de novo, atualizando os valores reais daquele
                  mês.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="bank-sync-transactions-month"
                    type="month"
                    value={month}
                    max={new Date().toISOString().slice(0, 7)}
                    onChange={(event) => setMonth(event.target.value)}
                    className="sm:w-44"
                  />
                  <Button
                    variant="outline"
                    disabled={sync.isPending || !month}
                    onClick={() => syncNow(month)}
                  >
                    {sync.isPending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
                    Ler mês selecionado
                  </Button>
                </div>
              </div>
              {ownTransfersAwaitingChoice ? (
                <OwnTransfersPrompt count={ownTransfersAwaitingChoice} />
              ) : null}
              {pendingCount ? (
                <div className="grid gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    aria-expanded={pendingOpen}
                    onClick={() => setPendingOpen((value) => !value)}
                    className="min-h-11 justify-between"
                  >
                    <span>Pagamentos aguardando confirmação ({pendingCount})</span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn("transition-transform", pendingOpen && "rotate-180")}
                    />
                  </Button>
                  {pendingOpen
                    ? status.pending.map((match) => (
                        <PendingMatch
                          key={match.id}
                          match={match}
                          confirming={confirm.isPending}
                          naming={nameMatch.isPending}
                          oneOffing={oneOff.isPending}
                          groups={status.oneOffGroups}
                          ignoring={ignore.isPending}
                          onConfirm={(candidateId: string | string[]) =>
                            run(
                              () => confirm.mutateAsync({ id: match.id, candidateId }),
                              match.direction === "credit"
                                ? "Receita vinculada."
                                : "Lançamento marcado como pago.",
                            )
                          }
                          onName={(name: string) =>
                            run(
                              () => nameMatch.mutateAsync({ id: match.id, name }),
                              "Nome cadastrado. As próximas já entram com esse nome.",
                            )
                          }
                          onOneOff={(groupName?: string) =>
                            run(
                              () => oneOff.mutateAsync({ id: match.id, groupName }),
                              groupName ? `Avulso em ${groupName}.` : "Lançamento avulso criado.",
                            )
                          }
                          onIgnore={() =>
                            run(
                              () => ignore.mutateAsync(match.id),
                              match.ownTransfer || match.cardBillPayment
                                ? "Movimento ignorado."
                                : "Lançamento criado com o nome do extrato.",
                            )
                          }
                        />
                      ))
                    : null}
                </div>
              ) : ownTransfersAwaitingChoice ? null : (
                <p className="text-muted-foreground text-sm">
                  Nenhum pagamento aguardando confirmação.
                </p>
              )}
              {status.oneOffGroups.length ? (
                <div className="grid gap-1">
                  <h3 className="font-medium text-sm">Avulsos</h3>
                  {status.oneOffGroups.map((group) => (
                    <p key={group.id} className="text-muted-foreground text-sm">
                      {group.name} — {formatCurrency(group.total)} · {group.count} lançamento
                      {group.count > 1 ? "s" : ""}
                    </p>
                  ))}
                </div>
              ) : null}
              {status.recent.length ? (
                <div className="grid gap-1">
                  <h3 className="font-medium text-sm">Marcados como pagos pelo banco</h3>
                  {status.recent.map((match) => (
                    <p key={match.id} className="text-muted-foreground text-sm">
                      {match.matchedName ?? match.description} — {formatCurrency(match.amount)} em{" "}
                      {new Date(`${match.date}T12:00:00`).toLocaleDateString("pt-BR")}
                      {match.sourceBank ? ` · Banco de origem: ${match.sourceBank}` : ""}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PendingMatch({
  match,
  confirming,
  naming,
  oneOffing,
  groups,
  ignoring,
  onConfirm,
  onName,
  onOneOff,
  onIgnore,
}: {
  match: BankSyncMatch;
  confirming: boolean;
  naming: boolean;
  oneOffing: boolean;
  groups: Array<{ id: string; name: string; total: number; count: number }>;
  ignoring: boolean;
  onConfirm: (candidateId: string | string[]) => void;
  onName: (name: string) => void;
  onOneOff: (groupName?: string) => void;
  onIgnore: () => void;
}) {
  const [choosingOther, setChoosingOther] = useState(false);
  const [namingNew, setNamingNew] = useState(false);
  const [oneOffOpen, setOneOffOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [newName, setNewName] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const optionsQuery = useQuery(bankSyncMatchOptionsQueryOptions(match.id, choosingOther));
  const options = useMemo(() => {
    const term = debouncedSearch
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const all = optionsQuery.data?.options ?? [];
    if (!term) return all;
    return all.filter((option) =>
      option.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .includes(term),
    );
  }, [optionsQuery.data, debouncedSearch]);

  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <p className="text-sm">
        <strong>{formatCurrency(match.amount)}</strong> em{" "}
        {new Date(`${match.date}T12:00:00`).toLocaleDateString("pt-BR")} — {match.description}
      </p>
      {match.sourceBank ? (
        <p className="text-muted-foreground text-sm">Banco de origem: {match.sourceBank}</p>
      ) : null}
      <p className="text-muted-foreground text-sm">
        {match.direction === "credit"
          ? "Qual receita foi essa entrada? Se adiantou dois pagamentos, divida entre os dois dias."
          : "Qual lançamento foi esse pagamento?"}
      </p>
      <div className="flex flex-wrap gap-2">
        {match.suggestedName &&
        !match.candidates.some(
          (candidate) =>
            candidate.name
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .toLowerCase() ===
            match.suggestedName
              ?.normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .toLowerCase(),
        ) ? (
          <Button
            size="sm"
            disabled={naming}
            className="h-auto max-w-full whitespace-normal text-left"
            onClick={() => onName(match.suggestedName ?? "")}
          >
            {naming ? <LoaderCircle className="animate-spin" /> : null}
            {match.suggestedName}
          </Button>
        ) : null}
        {match.candidates.map((candidate) => (
          <Button
            key={candidate.id}
            size="sm"
            disabled={confirming}
            className="h-auto max-w-full whitespace-normal text-left"
            onClick={() => onConfirm(candidate.id)}
          >
            {candidate.name}
            {candidate.personName ? ` · ${candidate.personName}` : ""}
            {candidate.dueDate
              ? ` · ${new Date(`${candidate.dueDate}T12:00:00`).toLocaleDateString("pt-BR")}`
              : ""}
          </Button>
        ))}
        {match.direction === "credit" && match.candidates.length >= 2 ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={confirming}
            onClick={() => onConfirm(match.candidates.slice(0, 2).map((candidate) => candidate.id))}
          >
            Dividir entre os dois dias
          </Button>
        ) : null}
        {match.ownTransfer ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={namingNew}
            onClick={() => setNamingNew((value) => !value)}
          >
            Cadastrar nome novo
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          aria-expanded={choosingOther}
          onClick={() => setChoosingOther((value) => !value)}
        >
          Escolher outro lançamento
        </Button>
        {match.ownTransfer || match.cardBillPayment ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={oneOffOpen}
            onClick={() => setOneOffOpen((value) => !value)}
          >
            Avulso
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={ignoring} onClick={onIgnore}>
          Nenhum desses
        </Button>
      </div>
      {oneOffOpen ? (
        <div className="grid gap-2">
          {groups.length ? (
            <div className="flex flex-wrap gap-2">
              {groups.map((group) => (
                <Button
                  key={group.id}
                  size="sm"
                  variant={groupName === group.name ? "default" : "outline"}
                  onClick={() => setGroupName(group.name)}
                >
                  {group.name}
                </Button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`bank-sync-one-off-group-${match.id}`}
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              placeholder="Ex.: Viagem"
              autoComplete="off"
              maxLength={80}
              aria-label="Nome do grupo"
            />
            <Button disabled={oneOffing} onClick={() => onOneOff(groupName.trim() || undefined)}>
              {oneOffing ? <LoaderCircle className="animate-spin" /> : null}
              Marcar avulso
            </Button>
          </div>
        </div>
      ) : null}
      {namingNew ? (
        <div className="grid gap-2">
          <Label htmlFor={`bank-sync-new-name-${match.id}`}>Nome desse gasto</Label>
          <p className="text-muted-foreground text-sm">
            Ex.: Mercado. Cria o lançamento já baixado com esse nome e aprende a descrição do
            extrato: nas próximas vezes já entra sozinho com esse nome, mesmo sem data fixa.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`bank-sync-new-name-${match.id}`}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="Ex.: Mercado"
              autoComplete="off"
              maxLength={120}
            />
            <Button disabled={naming || !newName.trim()} onClick={() => onName(newName.trim())}>
              {naming ? <LoaderCircle className="animate-spin" /> : null}
              Cadastrar e baixar
            </Button>
          </div>
        </div>
      ) : null}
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
                    {option.name}
                    {option.personName ? ` · ${option.personName}` : ""} —{" "}
                    {formatCurrency(option.amount)}
                    {option.settledAmount != null
                      ? ` · já pago ${formatCurrency(option.settledAmount)}`
                      : ""}
                    {option.dueDate
                      ? ` · vence ${new Date(`${option.dueDate}T12:00:00`).toLocaleDateString("pt-BR")}`
                      : ""}
                  </span>
                </Button>
              ))}
            </div>
          ) : (
            <div className="grid gap-2">
              <p className="text-muted-foreground text-sm">
                Nenhum lançamento em aberto encontrado com esse nome. Um lançamento com esse nome já
                baixado por outra movimentação não aparece aqui, para não baixar o mesmo lançamento
                duas vezes.
              </p>
              {search.trim() ? (
                <Button
                  variant="outline"
                  disabled={naming}
                  className="h-auto justify-start whitespace-normal py-2 text-left"
                  onClick={() => onName(search.trim())}
                >
                  {naming ? <LoaderCircle className="animate-spin" /> : null}
                  Cadastrar como “{search.trim()}” (novo lançamento já baixado)
                </Button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
