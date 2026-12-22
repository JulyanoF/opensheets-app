import type { BankIncomeSchedule, BankSyncMatch } from "@openmonetis/validators/bank-sync";
import { useQuery } from "@tanstack/react-query";
import { Landmark, LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SettingsSection } from "@/components/settings-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { peopleQueryOptions } from "@/features/people/people.queries";
import { formatCurrency } from "@/lib/money-presentation";
import {
  useConfirmBankSyncMatchMutation,
  useConnectBankSyncMutation,
  useDeleteIncomeScheduleMutation,
  useDisconnectBankSyncMutation,
  useIgnoreBankSyncMatchMutation,
  useSaveIncomeScheduleMutation,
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

        <IncomeSchedules schedules={status?.incomeSchedules ?? []} run={run} />

        {status?.pending.length ? (
          <div className="grid gap-3">
            <h3 className="font-medium text-sm">Pagamentos aguardando confirmação</h3>
            {status.pending.map((match) => (
              <PendingMatch
                key={match.id}
                match={match}
                confirming={confirm.isPending}
                ignoring={ignore.isPending}
                onConfirm={(candidateId: string | string[]) =>
                  run(
                    () => confirm.mutateAsync({ id: match.id, candidateId }),
                    match.direction === "credit"
                      ? "Receita vinculada."
                      : "Lançamento marcado como pago.",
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
  onConfirm: (candidateId: string | string[]) => void;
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
      <p className="text-muted-foreground text-sm">
        {match.direction === "credit"
          ? "Qual receita foi essa entrada? Se adiantou dois pagamentos (férias), divida entre os dois dias."
          : "Qual lançamento foi esse pagamento?"}
      </p>
      <div className="flex flex-wrap gap-2">
        {match.candidates.map((candidate) => (
          <Button
            key={candidate.id}
            size="sm"
            disabled={confirming}
            onClick={() => onConfirm(candidate.id)}
          >
            {candidate.name}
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

const selectClassName =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function parseNumberList(value: string) {
  return value
    .split(/[\s,;]+/)
    .map((part) => Number(part))
    .filter((part) => Number.isInteger(part) && part > 0);
}

function scheduleSummary(schedule: BankIncomeSchedule) {
  const rule =
    schedule.ruleType === "business_day"
      ? `${schedule.days[0]}º dia útil`
      : `dia${schedule.days.length > 1 ? "s" : ""} ${schedule.days.join(" e ")}`;
  const months = schedule.months.length ? ` · meses ${schedule.months.join(", ")}` : "";
  const next = schedule.nextExpectedDate
    ? ` · próximo ${new Date(`${schedule.nextExpectedDate}T12:00:00`).toLocaleDateString("pt-BR")}`
    : "";
  return `${schedule.kind === "thirteenth" ? "13º" : "Salário"} · ${rule}${months}${next}`;
}

/**
 * "Dias de pagamento": cadastra quando a receita cai (dia 5 e 20, quinto dia
 * útil, parcelas do 13º) para o crédito do banco vincular na data certa,
 * inclusive férias adiantadas divididas entre dois dias.
 */
function IncomeSchedules({
  schedules,
  run,
}: {
  schedules: BankIncomeSchedule[];
  run: (action: () => Promise<unknown>, success: string) => Promise<void>;
}) {
  const people = useQuery(peopleQueryOptions());
  const save = useSaveIncomeScheduleMutation();
  const remove = useDeleteIncomeScheduleMutation();
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"salary" | "thirteenth">("salary");
  const [ruleType, setRuleType] = useState<"fixed_days" | "business_day">("fixed_days");
  const [days, setDays] = useState("5, 20");
  const [months, setMonths] = useState("11, 12");
  const [expectedAmount, setExpectedAmount] = useState("");
  const [personId, setPersonId] = useState("");

  function edit(schedule: BankIncomeSchedule) {
    setEditingId(schedule.id);
    setName(schedule.name);
    setKind(schedule.kind);
    setRuleType(schedule.ruleType);
    setDays(schedule.days.join(", "));
    setMonths(schedule.months.join(", ") || "11, 12");
    setExpectedAmount(schedule.expectedAmount ? String(schedule.expectedAmount) : "");
    setPersonId(schedule.personId ?? "");
  }

  function reset() {
    setEditingId(undefined);
    setName("");
    setKind("salary");
    setRuleType("fixed_days");
    setDays("5, 20");
    setMonths("11, 12");
    setExpectedAmount("");
    setPersonId("");
  }

  const parsedDays = parseNumberList(days);
  const valid =
    name.trim().length > 0 &&
    parsedDays.length > 0 &&
    (ruleType === "fixed_days" || parsedDays.length === 1);

  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <div className="grid gap-1">
        <h3 className="font-medium text-sm">Dias de pagamento (receitas)</h3>
        <p className="text-muted-foreground text-sm">
          Cadastre quando cada receita cai — dia 5 e 20, quinto dia útil ou as parcelas do 13º. O
          crédito do banco vincula na data certa, mesmo sem lançamento criado à mão. Férias que
          adiantam o pagamento podem ser divididas entre os dois dias.
        </p>
      </div>
      {schedules.length ? (
        <div className="grid gap-2">
          {schedules.map((schedule) => (
            <div
              key={schedule.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-2"
            >
              <span className="min-w-0 text-sm">
                <strong>{schedule.name}</strong>
                <span className="block text-muted-foreground text-xs">
                  {scheduleSummary(schedule)}
                  {schedule.expectedAmount
                    ? ` · esperado ${formatCurrency(schedule.expectedAmount)}`
                    : ""}
                </span>
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => edit(schedule)}>
                  Editar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={remove.isPending}
                  onClick={() =>
                    run(() => remove.mutateAsync(schedule.id), "Dia de pagamento removido.")
                  }
                >
                  Remover
                </Button>
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="income-schedule-name">Nome da receita</Label>
          <Input
            id="income-schedule-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Salário Julyano"
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="income-schedule-kind">Tipo</Label>
            <select
              id="income-schedule-kind"
              className={selectClassName}
              value={kind}
              onChange={(event) => setKind(event.target.value as "salary" | "thirteenth")}
            >
              <option value="salary">Salário / receita mensal</option>
              <option value="thirteenth">13º (duas parcelas)</option>
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="income-schedule-rule">Regra do dia</Label>
            <select
              id="income-schedule-rule"
              className={selectClassName}
              value={ruleType}
              onChange={(event) => setRuleType(event.target.value as "fixed_days" | "business_day")}
            >
              <option value="fixed_days">Dias fixos do mês</option>
              <option value="business_day">Dia útil do mês</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="income-schedule-days">
              {ruleType === "business_day" ? "Qual dia útil (ex.: 5)" : "Dias (ex.: 5, 20)"}
            </Label>
            <Input
              id="income-schedule-days"
              value={days}
              onChange={(event) => setDays(event.target.value)}
              inputMode="numeric"
            />
          </div>
          {kind === "thirteenth" ? (
            <div className="grid gap-1.5">
              <Label htmlFor="income-schedule-months">Meses das parcelas (ex.: 11, 12)</Label>
              <Input
                id="income-schedule-months"
                value={months}
                onChange={(event) => setMonths(event.target.value)}
                inputMode="numeric"
              />
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="income-schedule-amount">Valor esperado (opcional)</Label>
            <Input
              id="income-schedule-amount"
              value={expectedAmount}
              onChange={(event) => setExpectedAmount(event.target.value)}
              inputMode="decimal"
              placeholder="Ex.: 3000"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="income-schedule-person">Pessoa (opcional)</Label>
            <select
              id="income-schedule-person"
              className={selectClassName}
              value={personId}
              onChange={(event) => setPersonId(event.target.value)}
            >
              <option value="">Conta principal</option>
              {(people.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={save.isPending || !valid}
            onClick={() =>
              run(async () => {
                await save.mutateAsync({
                  id: editingId,
                  input: {
                    name: name.trim(),
                    kind,
                    ruleType,
                    days: parsedDays,
                    months: kind === "thirteenth" ? parseNumberList(months) : [],
                    expectedAmount: expectedAmount
                      ? Number(expectedAmount.replace(",", "."))
                      : null,
                    personId: personId || null,
                  },
                });
                reset();
              }, "Dia de pagamento salvo.")
            }
          >
            {save.isPending ? <LoaderCircle className="animate-spin" /> : null}
            {editingId ? "Salvar alterações" : "Cadastrar dia de pagamento"}
          </Button>
          {editingId ? (
            <Button variant="outline" onClick={reset}>
              Cancelar edição
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
