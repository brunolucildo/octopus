import { Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { useApiKeysQuery, useCreateApiKey, useRevokeApiKey } from "../hooks";
import { API_KEY_MAX_ACTIVE, API_KEY_NAME_MAX_LENGTH, type ApiKeyView } from "../types";

type CreatedSecret = { name: string; secret: string };

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message !== "" ? cause.message : fallback;
}

function CreatedSecret({
  created,
  copied,
  copyError,
  onCopy,
  onDismiss,
}: {
  created: CreatedSecret;
  copied: boolean;
  copyError: string | null;
  onCopy: () => void;
  onDismiss: () => void;
}) {
  return (
    <section
      aria-labelledby="segredo-titulo"
      className="rounded-lg border border-primary/40 bg-primary/5 p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <KeyRound aria-hidden="true" className="mt-0.5 size-5 text-primary" />
        <div className="min-w-0 flex-1">
          <h3 id="segredo-titulo" className="font-semibold">
            Chave “{created.name}” criada
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Copie o segredo agora: ele não será mostrado novamente.
          </p>
          <code
            translate="no"
            className="mt-3 block w-full overflow-x-auto rounded-md border bg-background px-3 py-2 font-mono text-sm break-all"
          >
            {created.secret}
          </code>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={onCopy}>
              <Copy aria-hidden="true" />
              {copied ? "Copiado!" : "Copiar segredo"}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Guardei o segredo
            </Button>
          </div>
          {copied && (
            <p role="status" className="mt-2 text-sm text-muted-foreground">
              Segredo copiado para a área de transferência.
            </p>
          )}
          {copyError !== null && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {copyError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/** Gerenciamento das chaves de API da conta logada (spec 0017, R11). */
export function ApiKeysPanel() {
  const keys = useApiKeysQuery();
  const create = useCreateApiKey();
  const revoke = useRevokeApiKey();

  const [name, setName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedSecret | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [toRevoke, setToRevoke] = useState<ApiKeyView | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const revokeTriggerRef = useRef<HTMLButtonElement | null>(null);

  const activeCount = keys.data?.filter((key) => key.revokedAt === null).length ?? 0;
  const atLimit = activeCount >= API_KEY_MAX_ACTIVE;

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "") {
      setCreateError("Informe um nome para a chave.");
      nameRef.current?.focus();
      return;
    }
    if (trimmed.length > API_KEY_NAME_MAX_LENGTH) {
      setCreateError(`O nome deve ter no máximo ${API_KEY_NAME_MAX_LENGTH} caracteres.`);
      nameRef.current?.focus();
      return;
    }

    setCreateError(null);
    setCopied(false);
    setCopyError(null);
    try {
      const result = await create.mutateAsync(trimmed);
      setCreated({ name: result.name, secret: result.secret });
      setName("");
    } catch (cause) {
      setCreateError(messageOf(cause, "Não foi possível criar a chave de API."));
    }
  }

  async function handleCopy() {
    if (created === null) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(created.secret);
      setCopied(true);
    } catch {
      setCopyError("Não foi possível copiar automaticamente. Selecione o segredo e copie manualmente.");
    }
  }

  function dismissSecret() {
    setCreated(null);
    setCopied(false);
    setCopyError(null);
    nameRef.current?.focus();
  }

  function beginRevoke(key: ApiKeyView, trigger: HTMLButtonElement) {
    setToRevoke(key);
    setRevokeError(null);
    revokeTriggerRef.current = trigger;
  }

  async function confirmRevoke() {
    if (toRevoke === null) return;
    setRevokeError(null);
    try {
      await revoke.mutateAsync(toRevoke.id);
      toast.success("Chave de API revogada.");
      setToRevoke(null);
    } catch (cause) {
      setRevokeError(messageOf(cause, "Não foi possível revogar a chave de API."));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="criar-chave-titulo" className="rounded-lg border bg-card p-4 sm:p-5">
        <h3 id="criar-chave-titulo" className="font-semibold">
          Criar chave de API
        </h3>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Dê um nome para identificar o cliente MCP que usará esta chave. O segredo aparece só no ato
          da criação.
        </p>
        <form onSubmit={(event) => void handleCreate(event)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="nome-chave">Nome da chave</Label>
            <Input
              id="nome-chave"
              ref={nameRef}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ex.: Claude local"
              maxLength={API_KEY_NAME_MAX_LENGTH}
              disabled={atLimit || create.isPending}
              aria-invalid={createError !== null}
              aria-describedby={createError !== null ? "erro-criar-chave" : undefined}
            />
          </div>
          <Button type="submit" disabled={atLimit || create.isPending}>
            {create.isPending && <Loader2 aria-hidden="true" className="animate-spin" />}
            {create.isPending ? "Criando…" : "Criar chave de API"}
          </Button>
        </form>
        {atLimit && (
          <p role="status" className="mt-3 text-sm text-muted-foreground">
            Limite de {API_KEY_MAX_ACTIVE} chaves ativas atingido. Revogue uma chave para criar outra.
          </p>
        )}
        {createError !== null && (
          <p id="erro-criar-chave" role="alert" className="mt-3 text-sm text-destructive">
            {createError}
          </p>
        )}
      </section>

      {created !== null && (
        <CreatedSecret
          created={created}
          copied={copied}
          copyError={copyError}
          onCopy={() => void handleCopy()}
          onDismiss={dismissSecret}
        />
      )}

      <section aria-labelledby="lista-chaves-titulo" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="lista-chaves-titulo" className="font-semibold">
            Suas chaves
          </h3>
          {keys.data !== undefined && (
            <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
              {keys.data.length === 0
                ? "Nenhuma chave"
                : `${keys.data.length} ${keys.data.length === 1 ? "chave" : "chaves"} · ${activeCount} ${activeCount === 1 ? "ativa" : "ativas"}`}
            </p>
          )}
        </div>

        {keys.isPending && (
          <ul aria-busy="true" aria-label="Carregando chaves de API" className="flex flex-col gap-3">
            {[0, 1].map((index) => (
              <li key={index} className="rounded-lg border p-4">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="mt-2 h-3 w-56" />
              </li>
            ))}
          </ul>
        )}

        {keys.isError && (
          <Alert variant="destructive">
            <AlertTitle>Não foi possível carregar as chaves de API</AlertTitle>
            <AlertDescription>
              <p>{messageOf(keys.error, "Tente novamente em instantes.")}</p>
              <Button variant="outline" size="sm" onClick={() => void keys.refetch()}>
                Tentar novamente
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {keys.data?.length === 0 && (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            Nenhuma chave de API ainda. Crie a primeira para conectar um cliente MCP.
          </p>
        )}

        {keys.data !== undefined && keys.data.length > 0 && (
          <ul aria-label="Chaves de API" className="flex flex-col gap-3">
            {keys.data.map((key) => {
              const revoked = key.revokedAt !== null;
              return (
                <li key={key.id} className="rounded-lg border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{key.name}</span>
                        <Badge variant={revoked ? "secondary" : "default"}>
                          {revoked ? "Revogada" : "Ativa"}
                        </Badge>
                      </div>
                      <code translate="no" className="mt-1 block truncate text-xs text-muted-foreground">
                        {key.prefix}
                      </code>
                    </div>
                    {!revoked && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Revogar chave ${key.name}`}
                        onClick={(event) => beginRevoke(key, event.currentTarget)}
                      >
                        <Trash2 aria-hidden="true" />
                        Revogar
                      </Button>
                    )}
                  </div>
                  <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
                    <div>
                      <dt className="sr-only">Criada em</dt>
                      <dd>Criada em {formatDateTime(key.createdAt)}</dd>
                    </div>
                    <div>
                      <dt className="sr-only">Último uso</dt>
                      <dd>
                        Último uso: {key.lastUsedAt === null ? "—" : formatDateTime(key.lastUsedAt)}
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AlertDialog
        open={toRevoke !== null}
        onOpenChange={(next) => {
          if (revoke.isPending) return;
          if (!next) setRevokeError(null);
          if (!next) setToRevoke(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            if (revokeTriggerRef.current?.isConnected) {
              event.preventDefault();
              revokeTriggerRef.current.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Revogar a chave “{toRevoke?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              A chave <span translate="no">{toRevoke?.prefix}</span> deixa de funcionar
              imediatamente nos clientes MCP. Essa ação é irreversível e não afeta as outras chaves.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {revokeError !== null && (
            <p role="alert" className="text-sm text-destructive">
              {revokeError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoke.isPending}>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => void confirmRevoke()}
              disabled={revoke.isPending}
            >
              {revoke.isPending && <Loader2 aria-hidden="true" className="animate-spin" />}
              {revoke.isPending ? "Revogando…" : "Revogar chave"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
