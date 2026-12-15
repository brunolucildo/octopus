import { Loader2, Search } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSearchKnowledge } from "../hooks";
import { RAG_QUERY_MAX_LENGTH } from "../types";

const scoreFormatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

/** Testa a base: mostra os trechos que a busca devolveria a um agente. */
export function SearchPanel() {
  const search = useSearchKnowledge();
  const id = useId();
  const [query, setQuery] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed === "" || search.isPending) return;
    search.mutate(trimmed);
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-2">
          <Label htmlFor={id}>Pergunta</Label>
          <Input
            id={id}
            value={query}
            maxLength={RAG_QUERY_MAX_LENGTH}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ex.: Qual é o prazo de garantia?"
            autoComplete="off"
          />
        </div>
        <Button type="submit" disabled={search.isPending || query.trim() === ""}>
          {search.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Search aria-hidden="true" />
          )}
          {search.isPending ? "Buscando…" : "Buscar"}
        </Button>
      </form>

      <div aria-live="polite">
        {search.isError && (
          <p role="alert" className="text-sm text-destructive">
            {search.error.message}
          </p>
        )}
        {search.isSuccess && search.data.length === 0 && (
          <p className="text-sm text-muted-foreground">Nada encontrado na base de conhecimento.</p>
        )}
        {search.isSuccess && search.data.length > 0 && (
          <ol className="divide-y rounded-lg border">
            {search.data.map((result) => (
              <li key={`${result.sourceId}-${result.chunkIndex}`} className="px-4 py-3">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                  <span translate="no" className="font-medium text-foreground">
                    {result.sourceName}
                  </span>
                  <span className="tabular-nums">
                    trecho {result.chunkIndex + 1} · relevância{" "}
                    {scoreFormatter.format(result.score)}
                  </span>
                </p>
                <p className="mt-1 text-sm wrap-anywhere whitespace-pre-wrap">{result.text}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
