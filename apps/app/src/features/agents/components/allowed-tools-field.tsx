import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useToolsQuery } from "@/features/tools/hooks";
import { cn } from "@/lib/utils";

type AllowedToolsFieldProps = {
  id: string;
  selected: string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
  error: string | undefined;
};

const HINT =
  "O agente só pode usar as tools marcadas. Sem nenhuma marcada, ele responde só com o modelo.";

/** Lista todas as tools do catálogo e deixa marcar as que o agente pode usar. */
export function AllowedToolsField({
  id,
  selected,
  onChange,
  disabled,
  error,
}: AllowedToolsFieldProps) {
  const query = useToolsQuery();
  const catalog = query.data ?? [];
  // Tool marcada que saiu do catálogo continua aparecendo para poder ser desmarcada (a API recusa ids desconhecidos).
  const unavailable = query.isSuccess
    ? selected.filter((tool) => !catalog.some((t) => t.id === tool))
    : [];

  function toggle(toolId: string, checked: boolean) {
    onChange(checked ? [...selected, toolId] : selected.filter((item) => item !== toolId));
  }

  return (
    <div
      id={id}
      tabIndex={-1}
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={[error ? `${id}-error` : null, `${id}-hint`].filter(Boolean).join(" ")}
      className="grid gap-2 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <p id={`${id}-label`} className="text-sm leading-none font-medium">
        Tools permitidas
        <span className="font-normal text-muted-foreground"> (opcional)</span>
      </p>

      {query.isPending && (
        <div role="status" aria-busy="true" className="grid gap-2">
          <span className="sr-only">Carregando tools…</span>
          <Skeleton className="h-12 w-full" />
        </div>
      )}

      {query.isError && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 px-3 py-2 text-sm">
          <span role="alert">Não foi possível carregar as tools.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RotateCw aria-hidden="true" />
            Tentar novamente
          </Button>
        </div>
      )}

      {query.isSuccess && catalog.length === 0 && unavailable.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhuma tool disponível.</p>
      )}

      {query.isSuccess && (
        <ul className="grid gap-2">
          {[
            ...catalog.map((tool) => ({ ...tool, available: true })),
            ...unavailable.map((toolId) => ({
              id: toolId,
              description: "Tool indisponível. Desmarque para removê-la do agente.",
              sensitive: false,
              available: false,
            })),
          ].map((tool) => {
            const checkboxId = `${id}-${tool.id}`;
            return (
              <li key={tool.id}>
                <Label
                  htmlFor={checkboxId}
                  className={cn(
                    "flex min-h-10 cursor-pointer items-start gap-3 rounded-md border border-input px-3 py-2 font-normal transition-colors hover:bg-accent/60",
                    "has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10",
                    "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
                    !tool.available && "border-destructive/40",
                  )}
                >
                  <Checkbox
                    id={checkboxId}
                    checked={selected.includes(tool.id)}
                    onCheckedChange={(checked) => toggle(tool.id, checked === true)}
                    disabled={disabled}
                    className="mt-0.5"
                  />
                  <span className="grid gap-0.5">
                    <span translate="no" className="font-mono text-[0.8125rem]">
                      {tool.id}
                      {tool.sensitive && (
                        <span
                          translate="yes"
                          className="ml-2 font-sans text-xs text-amber-700 dark:text-amber-400"
                        >
                          sensível
                        </span>
                      )}
                    </span>
                    <span className="text-sm text-muted-foreground wrap-anywhere">
                      {tool.description}
                    </span>
                  </span>
                </Label>
              </li>
            );
          })}
        </ul>
      )}

      {catalog.some((tool) => tool.sensitive && selected.includes(tool.id)) && (
        <p
          role="note"
          className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm"
        >
          Executa comandos no servidor. Só use com a allowlist revisada.
        </p>
      )}

      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {HINT}
      </p>
    </div>
  );
}
