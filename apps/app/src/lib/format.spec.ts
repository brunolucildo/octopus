import { describe, expect, it } from "vitest";
import { formatDateTime } from "./format";

describe("formatDateTime", () => {
  const formatter = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "UTC",
  });

  it("formata a data ISO no padrão brasileiro", () => {
    expect(formatDateTime("2026-12-09T21:05:00.000Z", formatter)).toBe("09/12/2026, 21:05");
  });

  it("devolve o texto original quando a data é inválida", () => {
    expect(formatDateTime("ontem", formatter)).toBe("ontem");
  });
});
