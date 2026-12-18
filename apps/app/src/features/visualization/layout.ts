/** Ponto no espaço da cena (unidades do Three.js; y para cima). */
export type Point3 = { x: number; y: number; z: number };

/** Altura dos nós (pontas dos braços) e da base da cúpula. */
export const NODE_Y = -1.1;
export const DOME_RADIUS = 1.4;

const FIRST_RING_RADIUS = 4;
const RING_GAP = 2.4;
const FIRST_RING_CAPACITY = 8;
const RING_GROWTH = 6;

/**
 * Onde fica o nó de cada agente (composição "Núcleo e braços", spec 0020): anéis em volta do núcleo. O primeiro
 * anel cabe 8 agentes; cada anel seguinte, mais afastado, cabe 6 a mais. Anéis alternam o ângulo inicial para
 * que os braços de fora passem entre os de dentro.
 */
export function nodePositions(count: number): Point3[] {
  const positions: Point3[] = [];
  let ring = 0;
  while (positions.length < count) {
    const capacity = FIRST_RING_CAPACITY + ring * RING_GROWTH;
    const inRing = Math.min(capacity, count - positions.length);
    const radius = FIRST_RING_RADIUS + ring * RING_GAP;
    const offset = ring % 2 === 0 ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / inRing;
    for (let i = 0; i < inRing; i += 1) {
      const angle = offset + (i / inRing) * Math.PI * 2;
      positions.push({ x: radius * Math.cos(angle), y: NODE_Y - ring * 0.35, z: radius * Math.sin(angle) });
    }
    ring += 1;
  }
  return positions;
}

/** Raio do anel mais externo: a câmera se afasta para caber todos. */
export function outerRadius(positions: readonly Point3[]): number {
  return positions.reduce((max, p) => Math.max(max, Math.hypot(p.x, p.z)), FIRST_RING_RADIUS);
}

/** Pontos de controle do braço: sai da borda da cúpula, desce e curva até o nó. */
export function armPath(node: Point3): Point3[] {
  const angle = Math.atan2(node.z, node.x);
  const radius = Math.hypot(node.x, node.z);
  const at = (r: number, y: number): Point3 => ({ x: r * Math.cos(angle), y, z: r * Math.sin(angle) });
  return [at(DOME_RADIUS * 0.85, 0.05), at(DOME_RADIUS + radius * 0.25, -0.55), at(radius * 0.75, node.y + 0.1), at(radius, node.y)];
}
