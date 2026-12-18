import { useState } from "react";
import { Link } from "@/lib/router";
import { acceptConsent } from "../api";

/** Aviso de privacidade do primeiro uso (R23): o chat só libera depois do "Entendi", gravado por usuário. */
export function ConsentNotice({ onAccepted }: { onAccepted: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setSaving(true);
    setError(null);
    try {
      await acceptConsent();
      onAccepted();
    } catch {
      setError("Não foi possível registrar o aceite. Tente novamente.");
      setSaving(false);
    }
  }

  return (
    <div className="pai-scrim">
      <div role="dialog" aria-modal="true" aria-labelledby="pai-consent-title" className="pai-dialog">
        <h2 id="pai-consent-title" className="pai-display">
          Antes de começar
        </h2>
        <p>
          O Personal AI usa um provedor externo (OpenAI) para entender e responder. O <strong>texto</strong> das conversas, o{" "}
          <strong>áudio</strong> que você grava (não é guardado por nós) e os trechos que ele busca na web são enviados a esse
          provedor.
        </p>
        <p>
          Memórias, conhecimento, histórico e o registro das consultas ao banco ficam guardados até você apagar — no painel{" "}
          <em>Memória</em> e em cada conversa.
        </p>
        {error !== null && (
          <p role="alert" className="pai-error">
            {error}
          </p>
        )}
        <div className="pai-actions">
          <button type="button" className="pai-btn pai-btn-primary" onClick={() => void accept()} disabled={saving} autoFocus>
            {saving ? "Registrando…" : "Entendi"}
          </button>
          <Link to="/" className="pai-link">
            Sair do Personal AI
          </Link>
        </div>
      </div>
    </div>
  );
}
