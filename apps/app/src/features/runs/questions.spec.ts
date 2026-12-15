import { describe, expect, it } from "vitest";
import {
  answersInputError,
  buildAnswersInput,
  extractQuestions,
  NO_ANSWER_TEXT,
} from "./questions";

const OUTPUT = `Para te ajudar, preciso saber mais:

1. Quais são seus principais **interesses** e habilidades?
2. Você prefere trabalhar com pessoas ou com \`dados\`?
3. Qual é o seu nível de formação atual?
4. Você valoriza mais estabilidade ou flexibilidade no trabalho?

Com essas respostas, posso te ajudar a avaliar as opções.`;

describe("extractQuestions", () => {
  it("extrai itens de lista que terminam em ? e limpa o markdown", () => {
    expect(extractQuestions(OUTPUT)).toEqual([
      "Quais são seus principais interesses e habilidades?",
      "Você prefere trabalhar com pessoas ou com dados?",
      "Qual é o seu nível de formação atual?",
      "Você valoriza mais estabilidade ou flexibilidade no trabalho?",
    ]);
  });

  it("aceita marcadores, numeração com parêntese e ignora o que não é pergunta", () => {
    const text =
      "- Qual é o seu nome?\n* Onde você mora?\n2) Quantos anos você tem?\n- Isto é só um item.\nUma pergunta solta no texto?";
    expect(extractQuestions(text)).toEqual([
      "Qual é o seu nome?",
      "Onde você mora?",
      "Quantos anos você tem?",
    ]);
  });

  it("não devolve nada para saída sem perguntas em lista, nula ou vazia", () => {
    expect(extractQuestions("Faz 21 °C em São Paulo.")).toEqual([]);
    expect(extractQuestions(null)).toEqual([]);
    expect(extractQuestions("")).toEqual([]);
  });

  it("remove repetidas e limita a quantidade", () => {
    expect(extractQuestions("1. Qual?\n2. Qual?")).toEqual(["Qual?"]);
    const many = Array.from({ length: 30 }, (_, i) => `${i + 1}. Pergunta número ${i}?`).join("\n");
    expect(extractQuestions(many)).toHaveLength(20);
  });
});

describe("buildAnswersInput", () => {
  it("leva a pergunta original e cada pergunta com a resposta, marcando as puladas", () => {
    const input = buildAnswersInput({
      originalInput: "Quero saber em qual carreira seguir?\nAjude.",
      questions: ["Qual seu interesse?", "Qual sua formação?"],
      answers: ["  Tecnologia  ", "   "],
    });

    expect(input).toContain("> Quero saber em qual carreira seguir?\n> Ajude.");
    expect(input).toContain("**1. Qual seu interesse?**\nTecnologia");
    expect(input).toContain(`**2. Qual sua formação?**\n${NO_ANSWER_TEXT}`);
  });
});

describe("answersInputError", () => {
  it("só acusa quando passa do limite da API", () => {
    expect(answersInputError("a".repeat(10_000))).toBeNull();
    expect(answersInputError("a".repeat(10_001))).toContain("10001 de 10000");
  });
});
