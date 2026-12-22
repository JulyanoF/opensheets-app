import { ArrowLeftRight, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSetOwnTransfersVisibilityMutation } from "../bank-sync.mutations";

type Visibility = "hide" | "show";

function useVisibilityChoice() {
  const save = useSetOwnTransfersVisibilityMutation();
  async function choose(visibility: Visibility) {
    try {
      await save.mutateAsync(visibility);
      toast.success(
        visibility === "hide"
          ? "Transferências entre contas próprias ocultadas."
          : "Transferências entre contas próprias vão aparecer nas confirmações.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a escolha.");
    }
  }
  return { choose, saving: save.isPending };
}

function ChoiceButtons({
  current,
  saving,
  onChoose,
}: {
  current: Visibility | null;
  saving: boolean;
  onChoose: (visibility: Visibility) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant={current === "hide" ? "default" : "outline"}
        aria-pressed={current === "hide"}
        disabled={saving}
        className="min-h-11 flex-1 sm:flex-none"
        onClick={() => onChoose("hide")}
      >
        {saving ? <LoaderCircle className="animate-spin" /> : null}
        Ocultar
      </Button>
      <Button
        type="button"
        variant={current === "show" ? "default" : "outline"}
        aria-pressed={current === "show"}
        disabled={saving}
        className="min-h-11 flex-1 sm:flex-none"
        onClick={() => onChoose("show")}
      >
        {saving ? <LoaderCircle className="animate-spin" /> : null}
        Mostrar
      </Button>
    </div>
  );
}

/**
 * First appearance of a transfer between accounts of the same holder: ask
 * whether these show up for confirmation or stay hidden, instead of
 * deciding silently. Saving applies right away.
 */
export function OwnTransfersPrompt({ count }: { count: number }) {
  const { choose, saving } = useVisibilityChoice();
  return (
    <div className="grid gap-3 rounded-lg border border-brand/40 bg-brand/5 p-3">
      <div className="grid gap-1">
        <h3 className="flex items-center gap-2 font-medium text-sm">
          <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
          Transferência entre contas próprias
        </h3>
        <p className="text-sm">
          {count === 1
            ? "Apareceu 1 transferência entre contas da mesma titularidade."
            : `Apareceram ${count} transferências entre contas da mesma titularidade.`}{" "}
          Quer que elas apareçam aqui para confirmar, ou prefere ocultar? Dá para mudar depois em
          Ajustes → Integrações.
        </p>
      </div>
      <ChoiceButtons current={null} saving={saving} onChoose={choose} />
    </div>
  );
}

/** Saved show/hide choice for own-account transfers, changeable anytime. */
export function OwnTransfersVisibilityToggle({ current }: { current: Visibility | null }) {
  const { choose, saving } = useVisibilityChoice();
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <div className="grid gap-1">
        <h3 className="flex items-center gap-2 font-medium text-sm">
          <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
          Transferências entre contas próprias
        </h3>
        <p className="text-muted-foreground text-sm">
          {current === "hide"
            ? "Ocultas: não aparecem nos pagamentos aguardando confirmação."
            : current === "show"
              ? "Visíveis: aparecem nos pagamentos aguardando confirmação, como qualquer movimentação."
              : "Ainda não escolhido: quando a primeira aparecer, o Sincronizar extrato pergunta se quer mostrar ou ocultar."}
        </p>
      </div>
      <ChoiceButtons current={current} saving={saving} onChoose={choose} />
    </div>
  );
}
