import { describe, expect, it } from "vitest";
import { armPath, nodePositions, outerRadius } from "./layout";

describe("layout da cena (spec 0018)", () => {
  it("um nó por agente, todos em posições diferentes", () => {
    for (const count of [0, 1, 5, 8, 9, 30]) {
      const positions = nodePositions(count);
      expect(positions).toHaveLength(count);
      const keys = new Set(positions.map((p) => `${p.x.toFixed(3)},${p.z.toFixed(3)}`));
      expect(keys.size).toBe(count);
    }
  });

  it("até 8 agentes ficam num anel; mais que isso abre um anel mais afastado", () => {
    expect(outerRadius(nodePositions(8))).toBeCloseTo(4);
    expect(outerRadius(nodePositions(9))).toBeGreaterThan(4);
  });

  it("o braço termina exatamente no nó", () => {
    const [node] = nodePositions(3);
    const path = armPath(node!);
    expect(path.at(-1)).toEqual(node);
  });
});
