import { describe, expect, it } from "vitest";
import { RUN_ORIGIN_LABEL } from "./types";

describe("RUN_ORIGIN_LABEL", () => {
  it("rotula a origem github como GitHub (spec 0015, R21)", () => {
    expect(RUN_ORIGIN_LABEL.github).toBe("GitHub");
    expect(RUN_ORIGIN_LABEL.agent).toBe("Disparado por agente");
  });
});
