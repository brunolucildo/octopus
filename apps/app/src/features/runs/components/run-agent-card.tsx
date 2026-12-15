import { LoaderCircle, Play } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api-client";
import { formatDuration } from "@/lib/format";
import type { Agent } from "@/features/agents/types";
import { useRunAgent } from "../hooks";
import { RUN_INPUT_MAX_LENGTH } from "../types";

/** Mensagem do erro de envio: a API responde 400/404/409 com texto pronto; o resto vira o texto do client. */
function submitErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return "Agente não encontrado.";
    return error.message;
  }
  return "Não foi possível rodar o agente. Tente novamente.";
}

/**
 * Card "Rodar agente". Agentes com trigger cron rodam com o prompt padrão cadastrado, então
 * não têm campo de pergunta; os demais pedem a pergunta aqui.
 */
export function RunAgentCard({ agent }: { agent: Agent }) {
  const id = useId();
  const inputId = `${id}-input`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [result, setResult] = useState<string | undefined>();
  const mutation = useRunAgent(agent.id);

  const isCron = agent.trigger?.type === "cron";
  const defaultPrompt = agent.defaultPrompt?.trim() ?? "";
  const missingDefaultPrompt = isCron && defaultPrompt === "";
  const isInactive = agent.status === "inactive";
  const isRunning = mutation.isPending;
  const blocked = isInactive || missingDefaultPrompt;

  function submit() {
    if (isRunning || blocked) return;

    setResult(undefined);
    let text: string | undefined;

    if (!isCron) {
      text = input.trim();
      if (text === "") {
        setError("Escreva uma pergunta para o agente.");
        textareaRef.current?.focus();
        return;
      }
      if (text.length > RUN_INPUT_MAX_LENGTH) {
        setError(`A pergunta deve ter no máximo ${RUN_INPUT_MAX_LENGTH} caracteres.`);
        textareaRef.current?.focus();
        return;
      }
    }

    setError(undefined);
    mutation.mutate(text, {
      onSuccess: (run) => {
        if (run.status === "awaiting_approval") {
          // O run só decide o que fazer depois da revisão; a pergunta já foi enviada.
          setInput("");
          const proposed = run.steps.at(-1);
          const count = proposed?.toolCalls.length ?? 0;
          setResult(
            `O agente propôs executar ${count === 1 ? "1 tool" : `${count} tools`} e aguarda a sua aprovação. Abra “Revisar” no histórico abaixo.`,
          );
        } else if (run.status === "completed") {
          setInput("");
          setResult(`Run concluído em ${formatDuration(run.durationMs)}.`);
        } else {
          // A pergunta fica no campo para tentar de novo; o motivo aparece no histórico.
          setResult("O run falhou. Veja o motivo no histórico abaixo.");
        }
      },
      onError: (failure) => setError(submitErrorMessage(failure)),
    });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
    }
  }

  const describedBy = [error ? errorId : null, hintId].filter(Boolean).join(" ");

  return (
    <form onSubmit={handleSubmit} noValidate className="grid gap-3">
      {isCron ? (
        <div className="grid gap-1.5">
          <p id={`${id}-default-label`} className="text-sm leading-none font-medium">
            Prompt padrão
          </p>
          {missingDefaultPrompt ? (
            <p id={hintId} className="text-sm text-muted-foreground">
              Este agente cron ainda não tem prompt padrão. Edite o agente para cadastrá-lo.
            </p>
          ) : (
            <>
              <div
                tabIndex={0}
                aria-labelledby={`${id}-default-label`}
                className="max-h-40 overflow-y-auto overscroll-contain rounded-md border bg-card px-3 py-2 text-sm leading-relaxed wrap-anywhere focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <Markdown>{defaultPrompt}</Markdown>
              </div>
              <p id={hintId} className="text-xs text-muted-foreground">
                Agentes cron rodam com o prompt padrão cadastrado; o run espera terminar (até 60 s).
                Para mudar o texto, edite o agente.
              </p>
            </>
          )}
          {error && (
            <p id={errorId} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor={inputId}>Pergunta</Label>
          <Textarea
            ref={textareaRef}
            id={inputId}
            name="input"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              if (error) setError(undefined);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Pergunte algo ao agente…"
            autoComplete="off"
            rows={3}
            disabled={isRunning || isInactive}
            aria-invalid={error !== undefined}
            aria-describedby={describedBy}
            className="min-h-24"
          />
          {error && (
            <p id={errorId} className="text-sm text-destructive">
              {error}
            </p>
          )}
          <p id={hintId} className="text-xs text-muted-foreground">
            A API segura a requisição até o run terminar (até 60 s). Ctrl+Enter envia.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isRunning || blocked}>
          {isRunning ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" />
          ) : (
            <Play aria-hidden="true" />
          )}
          {isRunning ? "Rodando…" : "Rodar agente"}
        </Button>
        {isInactive && (
          <p className="text-sm text-muted-foreground">Ative o agente para rodá-lo.</p>
        )}
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {isRunning ? "Rodando o agente…" : result}
        </p>
      </div>
    </form>
  );
}
