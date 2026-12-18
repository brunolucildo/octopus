import { ArrowLeft, SendHorizontal } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Markdown } from "@/components/markdown";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CommandPopup, commandOptionId } from "@/features/chat/components/command-popup";
import {
  commandToken,
  filterCommands,
  helpText,
  parseLocalCommand,
  type ChatCommand,
} from "@/features/chat/commands";
import { useChat, type AssistantMessage, type ChatMessage } from "@/features/chat/use-chat";
import { AGENTS_PATH, Link, navigate } from "@/lib/router";
import { cn } from "@/lib/utils";

const STATUS_TEXT: Record<"routing" | "responding", string> = {
  routing: "Escolhendo agente…",
  responding: "Respondendo…",
};

function AssistantBubble({ message }: { message: AssistantMessage }) {
  const pending = message.status === "routing" || message.status === "responding";
  return (
    <div aria-busy={pending} className="flex flex-col gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">
        <span translate="no">{message.agentName ?? "Octopus"}</span>
      </p>
      <div
        className={cn(
          "rounded-lg border bg-card px-4 py-3 text-sm leading-relaxed wrap-anywhere",
          message.status === "error" && "border-destructive/60",
        )}
      >
        {message.text !== "" ? <Markdown>{message.text}</Markdown> : null}
        {pending && message.text === "" ? (
          <p className="text-muted-foreground">{STATUS_TEXT[message.status as "routing" | "responding"]}</p>
        ) : null}
        {message.status === "error" && message.error !== null ? (
          <p className={cn("text-destructive", message.text !== "" && "mt-2 border-t pt-2")}>
            <span className="font-medium">Falhou:</span> {message.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function MessageItem({ message }: { message: ChatMessage }) {
  if (message.role === "assistant") return <AssistantBubble message={message} />;
  if (message.role === "system") {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-medium text-muted-foreground">
          <span translate="no">Octopus</span>
        </p>
        <p className="rounded-lg border border-dashed bg-card px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
          {message.text}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">Você</p>
      <p className="max-w-[85%] rounded-lg bg-secondary px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
        {message.text}
      </p>
    </div>
  );
}

/** Texto do status global (região `aria-live`): o que o assistente está fazendo agora. */
function liveStatus(messages: readonly ChatMessage[]): string {
  // Mensagens locais (`/ajuda`) não são resposta do assistente: o status segue a última resposta real.
  let last: ChatMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") {
      last = messages[index];
      break;
    }
  }
  if (last?.role !== "assistant") return "";
  if (last.status === "routing" || last.status === "responding") return STATUS_TEXT[last.status];
  if (last.status === "error") return `Erro: ${last.error ?? "a resposta falhou."}`;
  return `Resposta de ${last.agentName ?? "Octopus"} concluída.`;
}

/**
 * Chat com roteamento Jev (spec 0019): sem cabeçalho nem rodapé globais, "Voltar" no topo, conversa rolável e
 * formulário embaixo. Enter envia, Shift+Enter quebra linha; a resposta chega em trechos já aprovados.
 */
export function ChatPage() {
  const { messages, formError, busy, send, clear, addLocalMessage } = useChat();
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listboxId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const errorId = useId();

  useEffect(() => {
    const list = listRef.current;
    if (list !== null) list.scrollTop = list.scrollHeight;
  }, [messages]);

  const localCommand = parseLocalCommand(draft);
  // Comando local não usa o chat: pode rodar mesmo durante uma resposta (R11).
  const canSend = draft.trim() !== "" && (localCommand !== null || !busy);

  const token = commandToken(draft);
  const matches = token === null ? [] : filterCommands(token);
  const popupOpen = token !== null && focused && dismissedFor !== draft;
  const hasOptions = popupOpen && matches.length > 0;
  const active = hasOptions ? matches[Math.min(activeIndex, matches.length - 1)] : undefined;

  function runCommand(command: ChatCommand) {
    setDraft("");
    switch (command.action) {
      case "clear":
        clear();
        break;
      case "agents":
        navigate(AGENTS_PATH);
        break;
      case "help":
        addLocalMessage(helpText());
        break;
    }
  }

  function complete(command: ChatCommand) {
    setDraft(`/${command.name} `);
    setActiveIndex(0);
    inputRef.current?.focus();
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    setDraft(event.target.value);
    setActiveIndex(0);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    if (localCommand !== null) {
      runCommand(localCommand);
      return;
    }
    void send(draft.trim(), () => setDraft(""));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (popupOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedFor(draft);
        return;
      }
      if (hasOptions) {
        const last = matches.length - 1;
        const current = Math.min(activeIndex, last);
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setActiveIndex(current === last ? 0 : current + 1);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setActiveIndex(current === 0 ? last : current - 1);
          return;
        }
        if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
          event.preventDefault();
          if (active !== undefined) complete(active);
          return;
        }
      }
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  return (
    <div className="flex h-dvh flex-col">
      <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 pt-3 sm:px-6">
        <Link to={AGENTS_PATH} className={buttonVariants({ variant: "ghost", className: "-ml-2 min-h-9" })}>
          <ArrowLeft aria-hidden="true" />
          Voltar
        </Link>
      </div>

      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-4 outline-none sm:px-6"
      >
        <h1 className="sr-only">Chat</h1>
        <div
          ref={listRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-6"
          aria-label="Conversa"
          role="log"
        >
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <p className="text-lg font-medium text-balance">Pergunte qualquer coisa aos seus agentes.</p>
              <p className="max-w-prose text-sm text-muted-foreground text-pretty">
                O Octopus escolhe o agente mais adequado para cada mensagem. Cada envio é independente: as
                mensagens anteriores não entram no contexto.
              </p>
            </div>
          ) : (
            <ol className="flex flex-col gap-6">
              {messages.map((message) => (
                <li key={message.id}>
                  <MessageItem message={message} />
                </li>
              ))}
            </ol>
          )}
        </div>
        <p role="status" aria-live="polite" className="sr-only">
          {liveStatus(messages)}
        </p>
      </main>

      <div className="border-t bg-card/60">
        <form onSubmit={handleSubmit} className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-3 sm:px-6">
          <label htmlFor={inputId} className="sr-only">
            Mensagem
          </label>
          <p aria-live="polite" className="sr-only">
            {popupOpen
              ? matches.length === 0
                ? "Nenhum comando encontrado."
                : `${matches.length} ${matches.length === 1 ? "comando disponível" : "comandos disponíveis"}`
              : ""}
          </p>
          <div className="relative flex items-end gap-2">
            {popupOpen ? (
              <CommandPopup id={listboxId} commands={matches} activeIndex={activeIndex} onSelect={complete} />
            ) : null}
            <Textarea
              ref={inputRef}
              id={inputId}
              value={draft}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              role="combobox"
              aria-haspopup="listbox"
              aria-autocomplete="list"
              aria-expanded={popupOpen}
              aria-controls={hasOptions ? listboxId : undefined}
              aria-activedescendant={active !== undefined ? commandOptionId(listboxId, active.name) : undefined}
              placeholder="Escreva sua mensagem…"
              rows={1}
              maxLength={10_000}
              aria-invalid={formError !== null}
              aria-describedby={formError !== null ? errorId : undefined}
              className="max-h-48 min-h-10 resize-none"
            />
            <Button type="submit" disabled={!canSend} className="min-h-10">
              <SendHorizontal aria-hidden="true" />
              Enviar
            </Button>
          </div>
          <p id={errorId} aria-live="polite" className="min-h-5 text-sm text-destructive">
            {formError}
          </p>
        </form>
      </div>
    </div>
  );
}
