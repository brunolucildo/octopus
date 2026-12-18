import { Plus, Trash2 } from "lucide-react";
import type { ConversationSummary } from "../api";
import { formatDateTime } from "@/lib/format";

type Props = {
  conversations: readonly ConversationSummary[] | undefined;
  loading: boolean;
  activeId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (conversation: ConversationSummary) => void;
};

export function ConversationList({ conversations, loading, activeId, onOpen, onNew, onDelete }: Props) {
  return (
    <nav aria-label="Conversas" className="pai-nav">
      <button type="button" className="pai-btn pai-btn-primary pai-wide" onClick={onNew}>
        <Plus aria-hidden="true" size={16} /> Nova conversa
      </button>
      {loading ? (
        <div aria-busy="true" aria-label="Carregando conversas" className="pai-skeletons">
          <span className="pai-skeleton" />
          <span className="pai-skeleton" />
          <span className="pai-skeleton" />
        </div>
      ) : conversations === undefined || conversations.length === 0 ? (
        <p className="pai-muted">Nenhuma conversa ainda.</p>
      ) : (
        <ul className="pai-conv-list">
          {conversations.map((conversation) => (
            <li key={conversation.id} className="pai-conv">
              <button
                type="button"
                className="pai-conv-open"
                aria-current={conversation.id === activeId ? "true" : undefined}
                onClick={() => onOpen(conversation.id)}
              >
                <span className="pai-conv-title">{conversation.title || "Sem título"}</span>
                <span className="pai-muted pai-small">{formatDateTime(conversation.updatedAt)}</span>
              </button>
              <button
                type="button"
                className="pai-btn pai-icon-btn pai-ghost"
                aria-label={`Apagar a conversa ${conversation.title}`}
                onClick={() => onDelete(conversation)}
              >
                <Trash2 aria-hidden="true" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
