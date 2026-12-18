import { describe, expect, it } from "vitest";
import { CHAT_COMMANDS, commandToken, filterCommands, helpText, parseLocalCommand, type ChatCommand } from "./commands";

describe("commandToken (R1)", () => {
  it("é o texto depois da barra quando o valor todo é um token", () => {
    expect(commandToken("/")).toBe("");
    expect(commandToken("/li")).toBe("li");
  });

  it("é null com texto antes, espaço, tabulação ou quebra de linha", () => {
    for (const value of ["", "olá /", " /", "/limpar ", "/a\tb", "/a\nb", "abc"]) {
      expect(commandToken(value)).toBeNull();
    }
  });
});

describe("filterCommands (R2)", () => {
  it("devolve todos em ordem alfabética com a consulta vazia", () => {
    expect(filterCommands("").map((c) => c.name)).toEqual(["agentes", "ajuda", "limpar"]);
  });

  it("filtra por prefixo ignorando caixa e acento", () => {
    expect(filterCommands("LI").map((c) => c.name)).toEqual(["limpar"]);
    expect(filterCommands("lím").map((c) => c.name)).toEqual(["limpar"]);
    expect(filterCommands("a").map((c) => c.name)).toEqual(["agentes", "ajuda"]);
    expect(filterCommands("xyz")).toEqual([]);
  });
});

describe("parseLocalCommand (R7, R8)", () => {
  it("reconhece /<comando> exato, com pontas aparadas e sem diferenciar caixa", () => {
    expect(parseLocalCommand("/limpar")?.action).toBe("clear");
    expect(parseLocalCommand("  /LIMPAR \n")?.action).toBe("clear");
    expect(parseLocalCommand("/agentes")?.action).toBe("agents");
    expect(parseLocalCommand("/ajuda")?.action).toBe("help");
  });

  it("trata como mensagem comum o desconhecido, o com argumento e o texto sem barra", () => {
    expect(parseLocalCommand("/inexistente")).toBeNull();
    expect(parseLocalCommand("/limpar algo")).toBeNull();
    expect(parseLocalCommand("limpar")).toBeNull();
    expect(parseLocalCommand("/")).toBeNull();
  });
});

describe("catálogo extensível (R14)", () => {
  it("um comando novo aparece no filtro, no parse e em /ajuda", () => {
    const extra: ChatCommand = { name: "novo", description: "Teste", action: "help" };
    const catalog = [...CHAT_COMMANDS, extra];
    expect(filterCommands("no", catalog)).toEqual([extra]);
    expect(parseLocalCommand("/novo", catalog)).toBe(extra);
    expect(helpText(catalog)).toContain("/novo — Teste");
  });

  it("/ajuda lista todos os comandos com descrição", () => {
    const text = helpText();
    for (const command of CHAT_COMMANDS) expect(text).toContain(`/${command.name} — ${command.description}`);
  });
});
