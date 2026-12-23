import type { BankIncomeSchedule } from "@openmonetis/validators/bank-sync";
import { useQuery } from "@tanstack/react-query";
import { Landmark, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SettingsSection } from "@/components/settings-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { peopleQueryOptions } from "@/features/people/people.queries";
import { formatCurrency } from "@/lib/money-presentation";
import {
  useConnectBankSyncMutation,
  useDeleteIncomeScheduleMutation,
  useDisconnectBankSyncMutation,
  useSaveIncomeScheduleMutation,
} from "../bank-sync.mutations";
import { bankSyncQueryOptions } from "../bank-sync.queries";
import { OwnTransfersVisibilityToggle } from "./own-transfers-visibility";

export function BankSyncSettings() {
  const query = useQuery(bankSyncQueryOptions());
  const connect = useConnectBankSyncMutation();
  const disconnect = useDisconnectBankSyncMutation();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [itemIds, setItemIds] = useState("");
  const [updating, setUpdating] = useState(false);
  const status = query.data;
  const connections = status?.connections ?? [];
  const myConnection = status?.myConnection ?? null;
  const showForm = !myConnection || updating;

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
        {connections.length ? (
          <div className="grid gap-2">
            {connections.map((connection) => (
              <div
                key={`${connection.name}-${connection.mine ? "mine" : "other"}`}
                className="grid gap-0.5 rounded-md bg-muted/50 px-3 py-2"
              >
                <p className="min-w-0 text-sm">
                  <strong>{connection.name}</strong>
                  {connection.mine ? <span className="text-muted-foreground"> (você)</span> : null}
                </p>
                <p className="text-muted-foreground text-xs">
                  {connection.itemCount} banco(s) conectado(s).
                  {connection.lastSyncAt
                    ? ` Última leitura: ${new Date(connection.lastSyncAt).toLocaleString("pt-BR")}.`
                    : ""}
                </p>
                {connection.lastError ? (
                  <p className="text-destructive text-sm">{connection.lastError}</p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {status?.connected ? (
          <>
            <p className="text-muted-foreground text-sm">
              Sincronizar o extrato e confirmar pagamentos pendentes fica na página de Lançamentos,
              no botão Sincronizar extrato. Aqui é só a configuração da conexão.
            </p>
            <OwnTransfersVisibilityToggle current={status.ownTransfersVisibility} />
          </>
        ) : null}
        {myConnection && !updating ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setUpdating(true)}>
              Atualizar minha conexão
            </Button>
            <Button
              variant="outline"
              disabled={disconnect.isPending}
              onClick={() => run(() => disconnect.mutateAsync(undefined), "Banco desconectado.")}
            >
              Desconectar
            </Button>
          </div>
        ) : null}
        {showForm ? (
          <>
            <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground text-sm">
              <li>
                Em <strong>meu.pluggy.ai</strong>, crie a conta gratuita e conecte seus bancos pelo
                Open Finance. É tudo por lá: não precisa do dashboard da Pluggy nem liberar modo
                produção.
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
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={connect.isPending || !clientId || !clientSecret || !itemIds}
                  onClick={() =>
                    run(async () => {
                      await connect.mutateAsync({
                        clientId: clientId.trim(),
                        clientSecret: clientSecret.trim(),
                        itemIds: itemIds
                          .split(/[\s,]+/)
                          .map((value) => value.trim())
                          .filter(Boolean),
                      });
                      setClientId("");
                      setClientSecret("");
                      setItemIds("");
                      setUpdating(false);
                    }, "Banco conectado e extrato lido.")
                  }
                >
                  {connect.isPending ? <LoaderCircle className="animate-spin" /> : null}
                  Conectar e ler extrato
                </Button>
                {updating ? (
                  <Button variant="outline" onClick={() => setUpdating(false)}>
                    Cancelar
                  </Button>
                ) : null}
              </div>
            </div>
          </>
        ) : null}

        <IncomeSchedules schedules={status?.incomeSchedules ?? []} run={run} />
      </div>
    </SettingsSection>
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
 * "Dias de pagamento": cadastra quando a receita cai para o crédito do
 * banco vincular na data certa.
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
          Cadastre quando cada receita cai — dias fixos, dia útil do mês ou as parcelas do 13º. O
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
            placeholder="Ex.: Salário mensal"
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
