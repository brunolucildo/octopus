import { describe, expect, it } from "vitest";
import {
  buildCreatePayload,
  buildTrigger,
  buildUpdatePayload,
  emptyFormValues,
  mapApiValidationErrors,
  validateForm,
  valuesFromAgent,
  type AgentFormValues,
} from "./form";
import { triggerKindLabel, triggerTarget, type Agent } from "./types";

const agent: Agent = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Suporte",
  description: "Atende clientes",
  instructions: "Responda com cordialidade.",
  model: "gpt-4.1-mini",
  temperature: 0.7,
  executionMode: "loop",
  defaultPrompt: null,
  allowedTools: [],
  requiresApproval: false,
  guardrails: { judge: false, pii: "flag" },
  trigger: { type: "webhook", config: { endpoint: "https://exemplo.test/hook" } },
  status: "active",
  createdAt: "2026-12-09T12:00:00.000Z",
  updatedAt: "2026-12-09T12:00:00.000Z",
};

function values(overrides: Partial<AgentFormValues> = {}): AgentFormValues {
  return { ...emptyFormValues, name: "Novo", instructions: "Fazer algo", ...overrides };
}

describe("modo de execução", () => {
  it("vem em loop por padrão e reflete o agente ao editar", () => {
    expect(emptyFormValues.executionMode).toBe("loop");
    expect(valuesFromAgent(agent).executionMode).toBe("loop");
    expect(valuesFromAgent({ ...agent, executionMode: "single_shot" }).executionMode).toBe(
      "single_shot",
    );
  });

  it("só envia na criação quando difere do padrão", () => {
    expect(buildCreatePayload(values())).not.toHaveProperty("executionMode");
    expect(buildCreatePayload(values({ executionMode: "single_shot" }))).toMatchObject({
      executionMode: "single_shot",
    });
  });

  it("só envia no PATCH quando mudou", () => {
    expect(buildUpdatePayload(valuesFromAgent(agent), agent)).toEqual({});
    expect(
      buildUpdatePayload({ ...valuesFromAgent(agent), executionMode: "single_shot" }, agent),
    ).toEqual({ executionMode: "single_shot" });
  });

  it("associa o erro da API ao campo", () => {
    const { fieldErrors } = mapApiValidationErrors(["executionMode: inválido"], "none");
    expect(fieldErrors.executionMode).toBe("inválido");
  });
});

describe("temperatura", () => {
  it("vem com 1.0 por padrão e mostra uma casa decimal ao editar", () => {
    expect(emptyFormValues.temperature).toBe("1.0");
    expect(valuesFromAgent(agent).temperature).toBe("0.7");
    expect(valuesFromAgent({ ...agent, temperature: 2 }).temperature).toBe("2.0");
  });

  it("aceita de 0.1 a 2.0 em passos de 0.1, com ponto ou vírgula", () => {
    for (const temperature of ["0.1", "0,3", "1", "1.0", "1.7", "2", "2.0", " 0.5 "]) {
      expect(validateForm(values({ temperature })), temperature).toEqual({});
    }
  });

  it("rejeita fora da faixa, fora do passo e texto", () => {
    expect(validateForm(values({ temperature: "0" })).temperature).toContain("entre 0.1 e 2.0");
    expect(validateForm(values({ temperature: "2.1" })).temperature).toContain("entre 0.1 e 2.0");
    expect(validateForm(values({ temperature: "0.05" })).temperature).toContain("entre 0.1 e 2.0");
    expect(validateForm(values({ temperature: "0.15" })).temperature).toContain("passos de 0.1");
    expect(validateForm(values({ temperature: "abc" })).temperature).toContain("Informe um número");
    expect(validateForm(values({ temperature: "-1" })).temperature).toContain("Informe um número");
  });

  it("na criação só envia a temperatura quando difere do padrão 1.0", () => {
    expect(buildCreatePayload(values({ temperature: "1.0" }))).not.toHaveProperty("temperature");
    expect(buildCreatePayload(values({ temperature: "" }))).not.toHaveProperty("temperature");
    expect(buildCreatePayload(values({ temperature: "0,3" }))).toMatchObject({ temperature: 0.3 });
  });

  it("na edição só envia quando mudou e volta ao padrão se o campo ficar em branco", () => {
    expect(buildUpdatePayload(valuesFromAgent(agent), agent)).toEqual({});
    expect(buildUpdatePayload({ ...valuesFromAgent(agent), temperature: "1.3" }, agent)).toEqual({
      temperature: 1.3,
    });
    expect(buildUpdatePayload({ ...valuesFromAgent(agent), temperature: "" }, agent)).toEqual({
      temperature: 1,
    });
  });

  it("associa o erro 400 da API ao campo temperatura", () => {
    const { fieldErrors } = mapApiValidationErrors(
      ["temperature: Temperatura deve ser no máximo 2.0."],
      "none",
    );
    expect(fieldErrors).toEqual({ temperature: "Temperatura deve ser no máximo 2.0." });
  });
});

describe("validateForm", () => {
  it("aceita o mínimo: nome e instruções", () => {
    expect(validateForm(values())).toEqual({});
  });

  it("exige nome e instruções (ignorando espaços)", () => {
    expect(validateForm(values({ name: "   ", instructions: "" }))).toEqual({
      name: "Informe o nome do agente.",
      instructions: "Informe as instruções do agente.",
    });
  });

  it("limita nome e modelo a 120 caracteres", () => {
    const errors = validateForm(values({ name: "a".repeat(121), model: "m".repeat(121) }));
    expect(errors.name).toContain("120");
    expect(errors.model).toContain("120");
  });

  it("valida o endpoint do webhook como URL http/https absoluta", () => {
    expect(validateForm(values({ triggerKind: "webhook", endpoint: "" })).endpoint).toBeDefined();
    expect(
      validateForm(values({ triggerKind: "webhook", endpoint: "/relativo" })).endpoint,
    ).toBeDefined();
    expect(
      validateForm(values({ triggerKind: "webhook", endpoint: "ftp://exemplo.test" })).endpoint,
    ).toBeDefined();
    expect(
      validateForm(values({ triggerKind: "webhook", endpoint: "https://exemplo.test/hook" })),
    ).toEqual({});
  });

  it("valida o cron como 5 campos", () => {
    expect(validateForm(values({ triggerKind: "cron", schedule: "" })).schedule).toBeDefined();
    expect(
      validateForm(values({ triggerKind: "cron", schedule: "* * * *" })).schedule,
    ).toBeDefined();
    expect(
      validateForm(values({ triggerKind: "cron", schedule: "a b c d e" })).schedule,
    ).toBeDefined();
    expect(
      validateForm(
        values({ triggerKind: "cron", schedule: "0 9 * * 1-5", defaultPrompt: "Resuma." }),
      ),
    ).toEqual({});
  });

  it("exige o prompt padrão só quando o trigger é cron", () => {
    const cron = { triggerKind: "cron", schedule: "0 9 * * 1-5" } as const;
    expect(validateForm(values({ ...cron, defaultPrompt: "   " })).defaultPrompt).toBeDefined();
    expect(
      validateForm(values({ ...cron, defaultPrompt: "a".repeat(10_001) })).defaultPrompt,
    ).toBeDefined();
    expect(
      validateForm(values({ triggerKind: "none", defaultPrompt: "" })).defaultPrompt,
    ).toBeUndefined();
  });

  it("ignora campos do trigger que não está selecionado", () => {
    expect(
      validateForm(values({ triggerKind: "none", endpoint: "lixo", schedule: "lixo" })),
    ).toEqual({});
  });
});

describe("buildCreatePayload", () => {
  it("omite opcionais em branco para a API usar os padrões", () => {
    expect(buildCreatePayload(values({ name: "  Novo  ", instructions: " Fazer " }))).toEqual({
      name: "Novo",
      instructions: "Fazer",
      status: "active",
    });
  });

  it("envia só o trigger selecionado", () => {
    const payload = buildCreatePayload(
      values({
        triggerKind: "cron",
        schedule: " 0  9 * * * ",
        defaultPrompt: "  Resuma.  ",
        endpoint: "https://ignorado.test",
        model: " gpt-5 ",
        description: " d ",
      }),
    );
    expect(payload).toEqual({
      name: "Novo",
      instructions: "Fazer algo",
      status: "active",
      description: "d",
      model: "gpt-5",
      defaultPrompt: "Resuma.",
      trigger: { type: "cron", config: { schedule: "0 9 * * *" } },
    });
  });

  it("não envia prompt padrão para agente sem cron, mesmo com texto sobrando no formulário", () => {
    const payload = buildCreatePayload(
      values({ triggerKind: "webhook", endpoint: "https://x.test/h", defaultPrompt: "sobra" }),
    );
    expect(payload).not.toHaveProperty("defaultPrompt");
  });
});

describe("buildUpdatePayload — prompt padrão", () => {
  const cronAgent: Agent = {
    ...agent,
    trigger: { type: "cron", config: { schedule: "0 9 * * 1-5" } },
    defaultPrompt: "Resuma.",
  };

  it("envia o prompt padrão só quando mudou", () => {
    expect(buildUpdatePayload(valuesFromAgent(cronAgent), cronAgent)).toEqual({});
    expect(
      buildUpdatePayload({ ...valuesFromAgent(cronAgent), defaultPrompt: " Novo " }, cronAgent),
    ).toEqual({ defaultPrompt: "Novo" });
  });

  it("ao trocar para cron envia trigger e prompt padrão juntos", () => {
    const payload = buildUpdatePayload(
      values({
        ...valuesFromAgent(agent),
        triggerKind: "cron",
        schedule: "0 9 * * *",
        defaultPrompt: "Oi",
      }),
      agent,
    );
    expect(payload).toEqual({
      trigger: { type: "cron", config: { schedule: "0 9 * * *" } },
      defaultPrompt: "Oi",
    });
  });

  it("ao sair do cron limpa o prompt padrão com null", () => {
    const payload = buildUpdatePayload(
      { ...valuesFromAgent(cronAgent), triggerKind: "none" },
      cronAgent,
    );
    expect(payload).toEqual({ trigger: null, defaultPrompt: null });
  });
});

describe("buildUpdatePayload", () => {
  it("devolve {} quando nada mudou", () => {
    expect(buildUpdatePayload(valuesFromAgent(agent), agent)).toEqual({});
  });

  it("envia só os campos alterados", () => {
    const payload = buildUpdatePayload(
      { ...valuesFromAgent(agent), name: " Suporte N2 ", status: "inactive" },
      agent,
    );
    expect(payload).toEqual({ name: "Suporte N2", status: "inactive" });
  });

  it("descrição limpa vira null", () => {
    expect(buildUpdatePayload({ ...valuesFromAgent(agent), description: "  " }, agent)).toEqual({
      description: null,
    });
  });

  it('"Sem trigger" vira trigger: null', () => {
    expect(buildUpdatePayload({ ...valuesFromAgent(agent), triggerKind: "none" }, agent)).toEqual({
      trigger: null,
    });
  });

  it("troca de tipo envia só o novo trigger", () => {
    const payload = buildUpdatePayload(
      { ...valuesFromAgent(agent), triggerKind: "cron", schedule: "0 9 * * *" },
      agent,
    );
    expect(payload).toEqual({ trigger: { type: "cron", config: { schedule: "0 9 * * *" } } });
  });

  it("modelo em branco volta ao padrão gpt-4.1-mini", () => {
    const custom = { ...agent, model: "gpt-5" };
    expect(buildUpdatePayload({ ...valuesFromAgent(custom), model: "" }, custom)).toEqual({
      model: "gpt-4.1-mini",
    });
  });

  it("nunca inclui id, createdAt ou updatedAt", () => {
    const payload = buildUpdatePayload({ ...valuesFromAgent(agent), name: "Outro" }, agent);
    expect(Object.keys(payload)).not.toEqual(
      expect.arrayContaining(["id", "createdAt", "updatedAt"]),
    );
  });
});

describe("trigger agent", () => {
  const targetId = "00000000-0000-4000-8000-0000000000aa";
  const chained: Agent = {
    ...agent,
    trigger: { type: "agent", config: { agentId: targetId } },
  };

  it("exige o agente de destino", () => {
    expect(validateForm(values({ triggerKind: "agent", targetAgentId: "" })).targetAgentId).toBe(
      "Selecione o agente de destino.",
    );
    expect(validateForm(values({ triggerKind: "agent", targetAgentId: targetId }))).toEqual({});
  });

  it("não exige destino nem prompt padrão com outros triggers", () => {
    expect(validateForm(values({ triggerKind: "none", targetAgentId: "" }))).toEqual({});
  });

  it("monta o trigger no payload de criação, sem prompt padrão", () => {
    const payload = buildCreatePayload(
      values({ triggerKind: "agent", targetAgentId: targetId, defaultPrompt: "sobra" }),
    );
    expect(payload.trigger).toEqual({ type: "agent", config: { agentId: targetId } });
    expect(payload).not.toHaveProperty("defaultPrompt");
  });

  it("preenche o formulário a partir do agente e só envia trigger quando ele muda", () => {
    const initial = valuesFromAgent(chained);
    expect(initial.triggerKind).toBe("agent");
    expect(initial.targetAgentId).toBe(targetId);
    expect(buildUpdatePayload(initial, chained)).toEqual({});
    expect(
      buildUpdatePayload(
        { ...initial, targetAgentId: "00000000-0000-4000-8000-0000000000bb" },
        chained,
      ),
    ).toEqual({
      trigger: { type: "agent", config: { agentId: "00000000-0000-4000-8000-0000000000bb" } },
    });
  });

  it("mapeia erro de trigger.config.agentId para o dropdown", () => {
    const { fieldErrors, unmapped } = mapApiValidationErrors(
      ["trigger.config.agentId: Agente de destino não encontrado ou inativo."],
      "agent",
    );
    expect(fieldErrors).toEqual({
      targetAgentId: "Agente de destino não encontrado ou inativo.",
    });
    expect(unmapped).toEqual([]);
  });
});

describe("mapApiValidationErrors", () => {
  it('associa mensagens "campo: texto" ao campo do formulário', () => {
    const { fieldErrors, unmapped } = mapApiValidationErrors(
      ["name: Nome é obrigatório.", "model: Modelo é obrigatório."],
      "none",
    );
    expect(fieldErrors).toEqual({ name: "Nome é obrigatório.", model: "Modelo é obrigatório." });
    expect(unmapped).toEqual([]);
  });

  it("associa erros do trigger ao campo ativo (endpoint ou schedule)", () => {
    expect(
      mapApiValidationErrors(["trigger.config.endpoint: URL inválida."], "webhook").fieldErrors,
    ).toEqual({
      endpoint: "URL inválida.",
    });
    expect(
      mapApiValidationErrors(["trigger.config.schedule: Cron inválido."], "cron").fieldErrors,
    ).toEqual({
      schedule: "Cron inválido.",
    });
  });

  it("mensagens sem campo conhecido ficam como resumo", () => {
    const { fieldErrors, unmapped } = mapApiValidationErrors(['Unrecognized key: "foo"'], "none");
    expect(fieldErrors).toEqual({});
    expect(unmapped).toEqual(['Unrecognized key: "foo"']);
  });
});

describe("tools permitidas", () => {
  it("o formulário novo começa sem nenhuma e a edição vem com as do agente", () => {
    expect(emptyFormValues.allowedTools).toEqual([]);
    expect(valuesFromAgent({ ...agent, allowedTools: ["get_temperature"] }).allowedTools).toEqual([
      "get_temperature",
    ]);
  });

  it("na criação só envia allowedTools quando há alguma marcada", () => {
    expect(buildCreatePayload(values())).not.toHaveProperty("allowedTools");
    expect(buildCreatePayload(values({ allowedTools: ["get_temperature"] }))).toMatchObject({
      allowedTools: ["get_temperature"],
    });
  });

  it("na edição envia a lista só quando mudou, ignorando a ordem, e [] limpa", () => {
    const current = { ...agent, allowedTools: ["a", "b"] };

    expect(buildUpdatePayload(valuesFromAgent(current), current)).toEqual({});
    expect(
      buildUpdatePayload({ ...valuesFromAgent(current), allowedTools: ["b", "a"] }, current),
    ).toEqual({});
    expect(
      buildUpdatePayload({ ...valuesFromAgent(current), allowedTools: ["a"] }, current),
    ).toEqual({
      allowedTools: ["a"],
    });
    expect(buildUpdatePayload({ ...valuesFromAgent(current), allowedTools: [] }, current)).toEqual({
      allowedTools: [],
    });
  });

  it("associa o erro da API ao campo de tools", () => {
    const { fieldErrors, unmapped } = mapApiValidationErrors(
      ['allowedTools: Tool desconhecida: "x".'],
      "none",
    );

    expect(fieldErrors.allowedTools).toBe('Tool desconhecida: "x".');
    expect(unmapped).toEqual([]);
  });
});

describe("guardrails do agente (spec 0014)", () => {
  it("vêm com o juiz desligado e PII em flag, e refletem o agente ao editar", () => {
    expect(emptyFormValues).toMatchObject({ judge: false, pii: "flag" });
    expect(
      valuesFromAgent({ ...agent, guardrails: { judge: true, pii: "block" } }),
    ).toMatchObject({ judge: true, pii: "block" });
  });

  it("na criação só envia os guardrails quando diferem dos padrões", () => {
    expect(buildCreatePayload(values())).not.toHaveProperty("guardrails");
    expect(buildCreatePayload(values({ judge: true }))).toMatchObject({
      guardrails: { judge: true, pii: "flag" },
    });
    expect(buildCreatePayload(values({ pii: "redact" }))).toMatchObject({
      guardrails: { judge: false, pii: "redact" },
    });
  });

  it("no PATCH envia só o campo de guardrail que mudou", () => {
    expect(buildUpdatePayload(valuesFromAgent(agent), agent)).toEqual({});
    expect(buildUpdatePayload({ ...valuesFromAgent(agent), pii: "block" }, agent)).toEqual({
      guardrails: { pii: "block" },
    });
    expect(buildUpdatePayload({ ...valuesFromAgent(agent), judge: true }, agent)).toEqual({
      guardrails: { judge: true },
    });
  });

  it("limita as instruções a 20.000 caracteres", () => {
    expect(validateForm(values({ instructions: "a".repeat(20_000) })).instructions).toBeUndefined();
    expect(validateForm(values({ instructions: "a".repeat(20_001) })).instructions).toMatch(/20000/);
  });
});

describe("trigger github (spec 0015)", () => {
  it("monta o trigger com o evento escolhido e vem em issue_opened por padrão", () => {
    expect(emptyFormValues.githubEvent).toBe("issue_opened");
    expect(buildTrigger(values({ triggerKind: "github", githubEvent: "pull_request_opened" }))).toEqual({
      type: "github",
      config: { event: "pull_request_opened" },
    });
  });

  it("reflete o agente ao editar e só manda PATCH quando o evento muda", () => {
    const githubAgent: Agent = { ...agent, trigger: { type: "github", config: { event: "issue_opened" } } };
    const formValues = valuesFromAgent(githubAgent);
    expect(formValues).toMatchObject({ triggerKind: "github", githubEvent: "issue_opened" });
    expect(buildUpdatePayload(formValues, githubAgent)).toEqual({});
    expect(buildUpdatePayload({ ...formValues, githubEvent: "pull_request_opened" }, githubAgent)).toEqual({
      trigger: { type: "github", config: { event: "pull_request_opened" } },
    });
  });

  it("associa o erro da API ao campo do evento e rotula o trigger", () => {
    const { fieldErrors } = mapApiValidationErrors(["trigger.config.event: Evento inválido."], "github");
    expect(fieldErrors).toEqual({ githubEvent: "Evento inválido." });
    expect(triggerKindLabel({ type: "github", config: { event: "issue_opened" } })).toBe("GitHub");
    expect(triggerTarget({ type: "github", config: { event: "pull_request_opened" } })).toBe("PR aberto");
  });
});
