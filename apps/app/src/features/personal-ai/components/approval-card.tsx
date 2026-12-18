import { ShieldAlert } from "lucide-react";
import type { ApprovalView } from "../api";

type Props = {
  approval: ApprovalView;
  disabled: boolean;
  onDecide: (decision: "approve" | "reject") => void;
};

/** Pede a decisão do operador sobre uma operação destrutiva (R8): o SQL é mostrado como o agente o enviou. */
export function ApprovalCard({ approval, disabled, onDecide }: Props) {
  const titleId = `pai-approval-${approval.approvalId}`;
  return (
    <section aria-labelledby={titleId} className="pai-approval">
      <h3 id={titleId} className="pai-approval-title">
        <ShieldAlert aria-hidden="true" size={18} /> Confirmação necessária
      </h3>
      <p>
        O agente quer executar uma operação destrutiva: <strong>{approval.summary}</strong>
      </p>
      <pre className="pai-code" tabIndex={0} aria-label="Instrução SQL proposta">
        {approval.sql}
      </pre>
      <div className="pai-actions">
        <button type="button" className="pai-btn pai-btn-danger" disabled={disabled} onClick={() => onDecide("approve")}>
          Aprovar e executar
        </button>
        <button type="button" className="pai-btn" disabled={disabled} onClick={() => onDecide("reject")}>
          Recusar
        </button>
      </div>
    </section>
  );
}
