import { describe, expect, it } from "vitest";
import { DEFAULT_API_URL, resolveApiUrl } from "./config";

describe("resolveApiUrl", () => {
  it("usa http://localhost:3002 quando a variável não existe ou está vazia", () => {
    expect(resolveApiUrl(undefined)).toBe(DEFAULT_API_URL);
    expect(resolveApiUrl("   ")).toBe("http://localhost:3002");
  });

  it('usa o valor informado e remove barras finais para não duplicar "/" nos caminhos', () => {
    expect(resolveApiUrl("https://api.exemplo.test")).toBe("https://api.exemplo.test");
    expect(resolveApiUrl("https://api.exemplo.test///")).toBe("https://api.exemplo.test");
  });
});
