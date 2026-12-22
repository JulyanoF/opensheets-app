import { useQuery } from "@tanstack/react-query";
import { Copy, Link2, LoaderCircle, Unlink, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SettingsSection } from "@/components/settings-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useCreateSharedInvite,
  useLeaveShared,
  useRedeemSharedInvite,
  useRevokeSharedInvite,
  useUnlinkShared,
} from "../shared-account.mutations";
import { sharedAccountQueryOptions } from "../shared-account.queries";
export function SharedAccountSettings() {
  const q = useQuery(sharedAccountQueryOptions());
  const create = useCreateSharedInvite();
  const revoke = useRevokeSharedInvite();
  const redeem = useRedeemSharedInvite();
  const unlink = useUnlinkShared();
  const leave = useLeaveShared();
  const [code, setCode] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const s = q.data;
  async function run(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível concluir.");
    }
  }
  return (
    <SettingsSection
      icon={Users}
      title="Conta compartilhada"
      description="Vincule outro login para vocês verem e editarem os mesmos lançamentos, como uma conta só."
    >
      <div className="grid gap-4">
        {q.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        {s?.role === "member" ? (
          <>
            <p className="text-sm">
              Você está vinculado à conta de <strong>{s.owner?.name}</strong> ({s.owner?.email}).
            </p>
            <Button
              variant="outline"
              className="w-full sm:w-fit"
              disabled={leave.isPending}
              onClick={() => {
                if (confirm("Desvincular sua conta? Você voltará aos seus próprios lançamentos."))
                  run(() => leave.mutateAsync(undefined), "Conta desvinculada.");
              }}
            >
              <Unlink /> Desvincular minha conta
            </Button>
          </>
        ) : null}
        {s && s.role !== "member" ? (
          <>
            {s.members.length ? (
              <div className="grid gap-2">
                <p className="font-medium text-sm">Pessoas vinculadas</p>
                {s.members.map((m) => (
                  <div
                    key={m.email}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                  >
                    <span className="min-w-0 text-sm">
                      <strong>{m.name}</strong>
                      <br />
                      <span className="text-muted-foreground">{m.email}</span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={unlink.isPending}
                      onClick={() => {
                        if (confirm(`Revogar o acesso de ${m.name}?`))
                          run(() => unlink.mutateAsync(m.email), "Acesso revogado.");
                      }}
                    >
                      Revogar
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Nenhuma outra conta vinculada ainda.</p>
            )}
            <div className="grid gap-2 rounded-lg border p-3">
              <p className="font-medium text-sm">Convidar outra pessoa</p>
              <p className="text-muted-foreground text-sm">
                Gere um código e mande para a outra pessoa. Ela cola o código nesta mesma tela, na
                conta dela. Vale por 24 horas e só uma vez.
              </p>
              {created ? (
                <div className="grid gap-2">
                  <p className="rounded-lg bg-muted p-3 text-center font-mono text-xl font-bold tracking-widest">
                    {created}
                  </p>
                  <Button
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard.writeText(created);
                      toast.success("Código copiado.");
                    }}
                  >
                    <Copy /> Copiar código
                  </Button>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={create.isPending}
                  onClick={() =>
                    run(async () => {
                      const r = await create.mutateAsync(undefined);
                      setCreated(r.code);
                    }, "Código gerado.")
                  }
                >
                  {create.isPending ? <LoaderCircle className="animate-spin" /> : <Link2 />} Gerar
                  código
                </Button>
                {s.pendingInviteExpiresAt || created ? (
                  <Button
                    variant="outline"
                    disabled={revoke.isPending}
                    onClick={() =>
                      run(async () => {
                        await revoke.mutateAsync(undefined);
                        setCreated(null);
                      }, "Código revogado.")
                    }
                  >
                    Revogar código
                  </Button>
                ) : null}
              </div>
              {s.pendingInviteExpiresAt && !created ? (
                <p className="text-muted-foreground text-sm">
                  Há um código ativo até{" "}
                  {new Date(s.pendingInviteExpiresAt).toLocaleString("pt-BR")}. Gerar outro revoga o
                  anterior.
                </p>
              ) : null}
            </div>
            {!s.members.length ? (
              <div className="grid gap-2 rounded-lg border p-3">
                <Label htmlFor="shared-code">Recebeu um código?</Label>
                <p className="text-muted-foreground text-sm">
                  Cole aqui para entrar na conta compartilhada da outra pessoa. Seus lançamentos
                  atuais ficam guardados na sua conta e voltam se desvincular.
                </p>
                <Input
                  id="shared-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ABCD-EFGH-IJKL"
                  autoComplete="off"
                  className="font-mono uppercase"
                />
                <Button
                  disabled={redeem.isPending || code.trim().length < 8}
                  onClick={() => {
                    if (confirm("Vincular sua conta usando esse código?"))
                      run(() => redeem.mutateAsync(code.trim()), "Conta vinculada.");
                  }}
                >
                  Vincular com código
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </SettingsSection>
  );
}
