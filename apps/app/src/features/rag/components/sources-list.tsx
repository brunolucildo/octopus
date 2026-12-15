import { RotateCw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useSourcesQuery } from "../hooks";
import { sourceTypeLabel, type Source } from "../types";
import { DeleteSourceDialog } from "./delete-source-dialog";

const COLUMNS = "md:grid-cols-[minmax(0,1fr)_8rem_5rem_7rem_8rem_2.5rem]";
const numberFormatter = new Intl.NumberFormat("pt-BR");

/** Fontes ingeridas, com estados de carregando, vazio e erro (com dica do Docker quando a base está fora). */
export function SourcesList() {
  const query = useSourcesQuery();
  const [pendingDelete, setPendingDelete] = useState<Source | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Carregando fontes" className="space-y-2">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-14 w-full" />
        ))}
      </div>
    );
  }

  if (query.isError) {
    const baseDown = query.error instanceof ApiError && query.error.status === 503;
    return (
      <Alert variant="destructive">
        <AlertTitle>Não foi possível carregar as fontes</AlertTitle>
        <AlertDescription>
          <p>{query.error instanceof Error ? query.error.message : "Erro desconhecido."}</p>
          {baseDown && (
            <p className="mt-1">
              Confira se o Pinecone Local está no ar:{" "}
              <code translate="no" className="font-mono">
                docker compose up -d
              </code>
              .
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            className="mt-3 text-foreground"
            onClick={() => void query.refetch()}
            disabled={query.isRefetching}
          >
            <RotateCw className={cn(query.isRefetching && "animate-spin")} aria-hidden="true" />
            {query.isRefetching ? "Tentando…" : "Tentar novamente"}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (query.data.length === 0) {
    return (
      <div className="rounded-lg border border-dashed px-6 py-8">
        <p className="font-medium">Nenhuma fonte ainda</p>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Cole um texto ou envie arquivos acima. Depois, libere a tool{" "}
          <code translate="no" className="font-mono text-[0.8125rem]">
            search_knowledge
          </code>{" "}
          nos agentes que devem consultar a base.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="overflow-hidden rounded-lg border">
        <div
          aria-hidden="true"
          className={cn(
            "hidden gap-x-3 border-b bg-card px-4 py-2 text-xs text-muted-foreground md:grid",
            COLUMNS,
          )}
        >
          <span>Fonte</span>
          <span>Tipo</span>
          <span>Trechos</span>
          <span>Caracteres</span>
          <span>Ingerida em</span>
          <span />
        </div>
        <ul className="divide-y">
          {query.data.map((source) => (
            <li
              key={source.id}
              className={cn("grid items-center gap-x-3 gap-y-1 px-4 py-3 md:min-h-14", COLUMNS)}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium" translate="no">
                  {source.name}
                </span>
              </span>
              <span className="text-sm text-muted-foreground md:block">
                <span className="sr-only">Tipo: </span>
                {sourceTypeLabel(source.type)}
              </span>
              <span className="text-sm text-muted-foreground tabular-nums md:block">
                <span className="sr-only">Trechos: </span>
                {numberFormatter.format(source.chunkCount)}
                <span className="md:hidden"> trechos</span>
              </span>
              <span className="text-sm text-muted-foreground tabular-nums md:block">
                <span className="sr-only">Caracteres: </span>
                {numberFormatter.format(source.characters)}
                <span className="md:hidden"> caracteres</span>
              </span>
              <span className="text-sm text-muted-foreground tabular-nums md:block">
                <span className="sr-only">Ingerida em: </span>
                {formatDateTime(source.createdAt)}
              </span>
              <span className="md:justify-self-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={(event) => {
                    openerRef.current = event.currentTarget;
                    setPendingDelete(source);
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  <span className="sr-only">Remover fonte {source.name}</span>
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <DeleteSourceDialog
        source={pendingDelete}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        returnFocusTo={openerRef}
      />
    </>
  );
}
