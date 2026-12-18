import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import {
  deleteAllKnowledge,
  deleteAllMemories,
  deleteKnowledge,
  deleteMemory,
  listKnowledge,
  listMemories,
  updateMemory,
  type MemoryItem,
} from "../api";

const KIND_LABEL = { fact: "Fato", preference: "Preferência", pattern: "Padrão" } as const;

const MEMORIES_KEY = ["personal-ai", "memories"] as const;
const KNOWLEDGE_KEY = ["personal-ai", "knowledge"] as const;

function MemoryRow({ memory, onSaved }: { memory: MemoryItem; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(memory.content);
  const save = useMutation({
    mutationFn: () => updateMemory(memory.id, draft.trim()),
    onSuccess: () => {
      setEditing(false);
      onSaved();
    },
  });
  const remove = useMutation({ mutationFn: () => deleteMemory(memory.id), onSuccess: onSaved });

  return (
    <li className="pai-mem">
      <span className="pai-tag">{KIND_LABEL[memory.kind]}</span>
      {editing ? (
        <>
          <label className="pai-sr" htmlFor={`mem-${memory.id}`}>
            Editar memória
          </label>
          <textarea id={`mem-${memory.id}`} className="pai-field" rows={2} value={draft} maxLength={500} onChange={(event) => setDraft(event.target.value)} />
          <div className="pai-actions">
            <button type="button" className="pai-btn pai-btn-primary" disabled={save.isPending || draft.trim() === ""} onClick={() => save.mutate()}>
              <Check aria-hidden="true" size={16} /> Salvar
            </button>
            <button type="button" className="pai-btn" onClick={() => { setEditing(false); setDraft(memory.content); }}>
              <X aria-hidden="true" size={16} /> Cancelar
            </button>
          </div>
          {save.isError && <p role="alert" className="pai-error">Não foi possível salvar.</p>}
        </>
      ) : (
        <>
          <p className="pai-mem-text">{memory.content}</p>
          <div className="pai-actions">
            <button type="button" className="pai-btn pai-icon-btn pai-ghost" aria-label={`Editar: ${memory.content}`} onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" size={16} />
            </button>
            <button type="button" className="pai-btn pai-icon-btn pai-ghost" aria-label={`Apagar: ${memory.content}`} disabled={remove.isPending} onClick={() => remove.mutate()}>
              <Trash2 aria-hidden="true" size={16} />
            </button>
          </div>
        </>
      )}
    </li>
  );
}

/** Painel "Memória" (R15): vê, edita (só memórias) e apaga o que o agente aprendeu; "esquecer tudo" pede confirmação. */
export function MemoryPanel() {
  const queryClient = useQueryClient();
  const memories = useQuery({ queryKey: MEMORIES_KEY, queryFn: listMemories });
  const knowledge = useQuery({ queryKey: KNOWLEDGE_KEY, queryFn: listKnowledge });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: MEMORIES_KEY });
    void queryClient.invalidateQueries({ queryKey: KNOWLEDGE_KEY });
  };
  const removeChunk = useMutation({ mutationFn: deleteKnowledge, onSuccess: refresh });
  const forgetAll = useMutation({
    mutationFn: async () => {
      await deleteAllMemories();
      await deleteAllKnowledge();
    },
    onSuccess: refresh,
  });

  const empty = (memories.data?.length ?? 0) === 0 && (knowledge.data?.length ?? 0) === 0;

  function confirmForgetAll() {
    if (window.confirm("Esquecer tudo? Memórias e conhecimento serão apagados de vez, inclusive do índice de busca.")) {
      forgetAll.mutate();
    }
  }

  return (
    <aside aria-label="Memória" className="pai-panel">
      <h2 className="pai-display">Memória</h2>
      {memories.isPending || knowledge.isPending ? (
        <div aria-busy="true" aria-label="Carregando memória" className="pai-skeletons">
          <span className="pai-skeleton" />
          <span className="pai-skeleton" />
        </div>
      ) : memories.isError || knowledge.isError ? (
        <p role="alert" className="pai-error">
          Não foi possível carregar a memória.
        </p>
      ) : empty ? (
        <p className="pai-muted">
          Ainda não aprendi nada sobre você. Conforme conversamos, guardo fatos, preferências e padrões — e você pode revisar tudo aqui.
        </p>
      ) : (
        <>
          <h3 className="pai-h3">Aprendido sobre você</h3>
          {memories.data.length === 0 ? <p className="pai-muted">Nada por enquanto.</p> : (
            <ul className="pai-mem-list">
              {memories.data.map((memory) => (
                <MemoryRow key={memory.id} memory={memory} onSaved={refresh} />
              ))}
            </ul>
          )}
          <h3 className="pai-h3">Conhecimento guardado</h3>
          {knowledge.data.length === 0 ? <p className="pai-muted">Nada por enquanto.</p> : (
            <ul className="pai-mem-list">
              {knowledge.data.map((chunk) => (
                <li key={chunk.id} className="pai-mem">
                  <span className="pai-tag">{chunk.source}</span>
                  <p className="pai-mem-text">{chunk.content}</p>
                  <button type="button" className="pai-btn pai-icon-btn pai-ghost" aria-label={`Apagar trecho de ${chunk.source}`} onClick={() => removeChunk.mutate(chunk.id)}>
                    <Trash2 aria-hidden="true" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="pai-btn pai-btn-danger" disabled={forgetAll.isPending} onClick={confirmForgetAll}>
            Esquecer tudo
          </button>
        </>
      )}
    </aside>
  );
}
