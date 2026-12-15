import { ArrowLeft, ArrowRight, Check, LoaderCircle, Send } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { useRunAgent } from "../hooks";
import { answersInputError, buildAnswersInput } from "../questions";
import type { Run } from "../types";
import { RunText } from "./run-parts";

function submitErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return "Agente não encontrado.";
    return error.message;
  }
  return "Não foi possível enviar as respostas. Tente novamente.";
}

/** Barra de progresso do quiz: respondidas / total (texto e barra; o estado nunca depende só da cor). */
function QuizProgress({ answered, total }: { answered: number; total: number }) {
  return (
    <div className="grid gap-1.5">
      <div
        role="progressbar"
        aria-label="Perguntas respondidas"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={answered}
        aria-valuetext={`${answered} de ${total} respondidas`}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${(answered / total) * 100}%` }}
        />
      </div>
      <p className="text-xs tabular-nums text-muted-foreground">
        {answered} de {total} respondidas
      </p>
    </div>
  );
}

/**
 * Quiz no lugar da saída: uma pergunta por vez, navegação por números e envio das respostas como
 * novo run. A saída original continua acessível pelo link "Ver saída do agente".
 */
export function RunQuiz({ run, questions }: { run: Run; questions: string[] }) {
  const id = useId();
  const questionId = `${id}-question`;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const focusOnChange = useRef(false);
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ""));
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | undefined>();
  const [sent, setSent] = useState(false);
  const [showOutput, setShowOutput] = useState(false);
  const mutation = useRunAgent(run.agentId);

  const total = questions.length;
  const isLast = index === total - 1;
  const answered = answers.filter((answer) => answer.trim() !== "").length;
  const isSending = mutation.isPending;

  // Move o foco para o campo ao trocar de pergunta (não na primeira renderização da lista).
  useEffect(() => {
    if (focusOnChange.current) textareaRef.current?.focus();
  }, [index]);

  if (sent || showOutput) {
    return (
      <div className="grid gap-2">
        <RunText label="Saída" text={run.output ?? ""} />
        {sent ? (
          <p role="status" className="text-sm text-muted-foreground">
            Respostas enviadas. O novo run está no topo do histórico.
          </p>
        ) : (
          <div>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0"
              onClick={() => setShowOutput(false)}
            >
              Voltar ao quiz
            </Button>
          </div>
        )}
      </div>
    );
  }

  function go(next: number) {
    focusOnChange.current = true;
    setIndex(Math.min(Math.max(next, 0), total - 1));
  }

  function setAnswer(value: string) {
    setAnswers((current) => current.map((answer, i) => (i === index ? value : answer)));
    if (error) setError(undefined);
  }

  function fail(message: string) {
    setError(message);
    textareaRef.current?.focus();
  }

  function submit() {
    if (isSending) return;
    if (answered === 0) return fail("Responda ao menos uma pergunta para enviar.");

    const input = buildAnswersInput({ originalInput: run.input, questions, answers });
    const tooLong = answersInputError(input);
    if (tooLong !== null) return fail(tooLong);

    setError(undefined);
    // `mutateAsync`: com o run novo concluído, este quiz sai da lista (já não é o último) e os
    // callbacks do `mutate` não rodariam; a promessa resolve de qualquer forma (toast garantido).
    mutation
      .mutateAsync(input)
      .then((created) => {
        if (created.status === "completed") {
          toast.success("Respostas enviadas. O novo run está no histórico.");
          setSent(true);
        } else {
          // As respostas ficam no quiz para tentar de novo; o motivo aparece no histórico.
          setError("O run falhou. Veja o motivo no histórico e tente enviar de novo.");
        }
      })
      .catch((failure: unknown) => setError(submitErrorMessage(failure)));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (isLast) submit();
    else go(index + 1);
  }

  return (
    <section
      aria-label="Perguntas do agente"
      className="grid min-w-0 gap-4 rounded-md border bg-card p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-xs text-muted-foreground">
          O agente fez {total === 1 ? "1 pergunta" : `${total} perguntas`}. Suas respostas vão como
          um novo run.
        </p>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={() => setShowOutput(true)}
        >
          Ver saída do agente
        </Button>
      </div>

      <QuizProgress answered={answered} total={total} />

      <nav aria-label="Perguntas" className="flex flex-wrap gap-2">
        {questions.map((question, i) => {
          const done = (answers[i] ?? "").trim() !== "";
          return (
            <button
              key={question}
              type="button"
              onClick={() => go(i)}
              disabled={isSending}
              aria-current={i === index ? "step" : undefined}
              aria-label={`Pergunta ${i + 1}${done ? ", respondida" : ""}`}
              className={cn(
                "inline-flex size-9 items-center justify-center rounded-md border text-sm tabular-nums transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50",
                i === index && "border-primary bg-primary/10 font-medium",
              )}
            >
              {done && i !== index ? <Check aria-hidden="true" className="size-4" /> : i + 1}
            </button>
          );
        })}
      </nav>

      <div className="grid gap-3">
        <p className="text-xs text-muted-foreground tabular-nums">
          Pergunta {index + 1} de {total}
        </p>
        <h4 id={questionId} className="text-base leading-snug font-medium wrap-anywhere">
          {questions[index]}
        </h4>
        <Textarea
          ref={textareaRef}
          aria-labelledby={questionId}
          aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
          aria-invalid={error !== undefined}
          value={answers[index] ?? ""}
          onChange={(event) => setAnswer(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Escreva sua resposta…"
          autoComplete="off"
          rows={4}
          disabled={isSending}
          className="min-h-28"
        />
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          Pode pular perguntas: elas vão como “sem resposta”.{" "}
          {isLast ? "Ctrl+Enter envia." : "Ctrl+Enter vai para a próxima."}
        </p>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={() => go(index - 1)}
          disabled={index === 0 || isSending}
        >
          <ArrowLeft aria-hidden="true" />
          Anterior
        </Button>
        {isLast ? (
          <Button type="button" onClick={submit} disabled={isSending}>
            {isSending ? (
              <LoaderCircle aria-hidden="true" className="animate-spin" />
            ) : (
              <Send aria-hidden="true" />
            )}
            {isSending ? "Enviando…" : "Enviar respostas"}
          </Button>
        ) : (
          <Button type="button" onClick={() => go(index + 1)} disabled={isSending}>
            Próxima
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {isSending ? "Enviando as respostas ao agente…" : ""}
      </p>
    </section>
  );
}
