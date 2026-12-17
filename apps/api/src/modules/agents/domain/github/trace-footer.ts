const MAX_NAME_LENGTH = 80;

const MARKER = /<!-- (?:octopus|multi-agents):run=([0-9a-f-]{36});agent=([0-9a-f-]{36});depth=(\d{1,3}) -->/;

export const MAX_ISSUE_CHAIN_DEPTH = 3;

export type TraceFooterInput = {
  agentName: string;
  agentId: string;
  runId: string;
  /** Profundidade a gravar no marcador (a issue criada leva a do run + 1). */
  depth: number;
  kind: 'issue' | 'comment' | 'review';
};

function safeName(name: string): string {
  return name.replaceAll(/[`\r\n]/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

/**
 * Rodapé de rastreio das publicações dos agentes no GitHub (spec 0015, R4/R25): texto visível com o agente e o run
 * e um marcador HTML com a profundidade da cadeia, lido de volta pelo receptor (`parseTraceDepth`).
 */
export function buildTraceFooter({ agentName, agentId, runId, depth, kind }: TraceFooterInput): string {
  const name = safeName(agentName);
  const visible = {
    issue: `_Criada pelo agente \`${name}\`, run \`${runId}\`._`,
    comment: `_Comentário automático — agente \`${name}\`, run \`${runId}\`._`,
    review: `_Revisão automática — agente \`${name}\`, run \`${runId}\`._`,
  }[kind];
  return `${visible}\n<!-- octopus:run=${runId};agent=${agentId};depth=${depth} -->`;
}

/** Profundidade gravada no rodapé; texto sem marcador conta como 0. */
export function parseTraceDepth(body: string | null | undefined): number {
  const match = MARKER.exec(body ?? '');
  return match?.[3] === undefined ? 0 : Number(match[3]);
}
