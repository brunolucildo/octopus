import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Menu } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "@/lib/router";
import { deleteConversation, getConsent, listConversations, type ConversationSummary } from "../api";
import { PERSONAL_QUERY_KEYS, usePersonalChat, type Phase } from "../use-personal-chat";
import { ApprovalCard } from "./approval-card";
import { Composer } from "./composer";
import { ConsentNotice } from "./consent-notice";
import { ConversationList } from "./conversation-list";
import { MemoryPanel } from "./memory-panel";
import { MessageList } from "./message-list";

const STATUS_TEXT: Record<Phase, string> = {
  idle: "",
  thinking: "Pensando…",
  streaming: "Respondendo…",
  audio: "Transcrevendo e respondendo…",
};

/** Tela `/personal-ai`: produto à parte, com layout, tipografia e paleta próprios (R17). */
export function PersonalAiScreen() {
  const queryClient = useQueryClient();
  const chat = usePersonalChat();
  const consent = useQuery({ queryKey: ["personal-ai", "consent"], queryFn: getConsent });
  const conversations = useQuery({ queryKey: PERSONAL_QUERY_KEYS.conversations, queryFn: listConversations, enabled: consent.data?.accepted === true });
  const [showMemory, setShowMemory] = useState(false);
  const [showNav, setShowNav] = useState(false);
  const [seed, setSeed] = useState<{ text: string; nonce: number } | null>(null);

  const remove = useMutation({
    mutationFn: deleteConversation,
    onSuccess: (_data, id) => {
      if (chat.conversationId === id) chat.reset();
      void queryClient.invalidateQueries({ queryKey: PERSONAL_QUERY_KEYS.conversations });
    },
  });

  const confirmDelete = useCallback(
    (conversation: ConversationSummary) => {
      if (window.confirm(`Apagar a conversa "${conversation.title}"? O que o agente já aprendeu continua guardado; apague no painel Memória.`)) {
        remove.mutate(conversation.id);
      }
    },
    [remove],
  );

  if (consent.isPending) {
    return (
      <div className="pai" aria-busy="true">
        <p className="pai-muted pai-center">Carregando…</p>
      </div>
    );
  }
  if (consent.isError) {
    return (
      <div className="pai">
        <div className="pai-center">
          <p role="alert" className="pai-error">
            {consent.error instanceof Error ? consent.error.message : "Não foi possível abrir o Personal AI."}
          </p>
          <button type="button" className="pai-btn" onClick={() => void consent.refetch()}>
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pai">
      {!consent.data.accepted && <ConsentNotice onAccepted={() => void consent.refetch()} />}
      <header className="pai-top">
        <button type="button" className="pai-btn pai-icon-btn pai-only-narrow" aria-label="Conversas" aria-expanded={showNav} onClick={() => setShowNav((open) => !open)}>
          <Menu aria-hidden="true" size={20} />
        </button>
        <h1 className="pai-brand">
          Personal <span>AI</span>
        </h1>
        <button type="button" className="pai-btn" aria-pressed={showMemory} onClick={() => setShowMemory((open) => !open)}>
          <Brain aria-hidden="true" size={16} /> Memória
        </button>
        <Link to="/" className="pai-link">
          Sair do Personal AI
        </Link>
      </header>
      <div className="pai-body">
        <div className={`pai-side${showNav ? " pai-open" : ""}`}>
          <ConversationList
            conversations={conversations.data}
            loading={conversations.isPending && consent.data.accepted}
            activeId={chat.conversationId}
            onOpen={(id) => {
              void chat.open(id);
              setShowNav(false);
            }}
            onNew={() => {
              chat.reset();
              setShowNav(false);
            }}
            onDelete={confirmDelete}
          />
        </div>
        <main id="conteudo" tabIndex={-1} className="pai-main">
          <MessageList items={chat.items} status={STATUS_TEXT[chat.phase]} onSuggestion={(text) => setSeed({ text, nonce: Date.now() })} />
          {chat.approvals.map((approval) => (
            <ApprovalCard key={approval.approvalId} approval={approval} disabled={chat.busy} onDecide={(decision) => void chat.decide(approval, decision)} />
          ))}
          <Composer
            busy={chat.busy || !consent.data.accepted}
            formError={chat.formError}
            failedRecording={chat.failedRecording}
            draftSeed={seed}
            onSendText={(text, onAccepted) => void chat.sendMessage(text, onAccepted)}
            onSendVoice={(recording) => void chat.sendVoice(recording)}
            onDiscardRecording={chat.discardFailedRecording}
          />
        </main>
        {showMemory && <MemoryPanel />}
      </div>
    </div>
  );
}
