import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCreateTextSource } from "../hooks";
import { RAG_SOURCE_NAME_MAX_LENGTH, RAG_TEXT_MAX_CHARS } from "../types";

const charsFormatter = new Intl.NumberFormat("pt-BR");

/** Cola um texto e o ingere como uma fonte. O texto digitado é mantido se a API recusar. */
export function TextSourceForm() {
  const create = useCreateTextSource();
  const ids = useId();
  const nameId = `${ids}-name`;
  const textId = `${ids}-text`;
  const hintId = `${ids}-hint`;
  const errorId = `${ids}-error`;

  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending) return;

    if (text.trim() === "") {
      setError("Cole um texto para ingerir.");
      return;
    }
    if (text.length > RAG_TEXT_MAX_CHARS) {
      setError(`O texto passa de ${charsFormatter.format(RAG_TEXT_MAX_CHARS)} caracteres.`);
      return;
    }

    setError(null);
    try {
      const source = await create.mutateAsync({
        text,
        ...(name.trim() === "" ? {} : { name: name.trim() }),
      });
      toast.success(`Fonte “${source.name}” ingerida em ${source.chunkCount} trecho(s).`);
      setName("");
      setText("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível ingerir o texto.");
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <Label htmlFor={nameId}>Nome (opcional)</Label>
        <Input
          id={nameId}
          value={name}
          maxLength={RAG_SOURCE_NAME_MAX_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder="Ex.: Política de garantia"
          autoComplete="off"
          disabled={create.isPending}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={textId}>Texto</Label>
        <Textarea
          id={textId}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (error) setError(null);
          }}
          rows={8}
          className="max-h-96 min-h-40"
          placeholder="Cole aqui o conteúdo que os agentes poderão consultar."
          aria-invalid={error !== null}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          disabled={create.isPending}
        />
        <p id={hintId} className="text-xs text-muted-foreground tabular-nums">
          {charsFormatter.format(text.length)} / {charsFormatter.format(RAG_TEXT_MAX_CHARS)}{" "}
          caracteres
        </p>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <div>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {create.isPending ? "Ingerindo…" : "Ingerir texto"}
        </Button>
      </div>
    </form>
  );
}
