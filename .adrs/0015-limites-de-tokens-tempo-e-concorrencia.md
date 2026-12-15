# 0015 — Limites de tokens, tempo e concorrência dos runs

- **Status:** aceito
- **Data:** 2026-12-15
- **Spec:** `.specs/0014-agent-security-hardening.md` (R13–R25)
- **Relacionados:** `.adrs/0003-execucao-de-agentes-runs.md`, `.adrs/0006-loop-do-agente-fora-da-mastra.md`, `.adrs/0012-run-pausado-aguardando-aprovacao.md` (a espera de aprovação fora do tempo)

## Contexto

Cada iteração chama um provedor pago. Não havia teto de tokens por chamada, por run ou por cadeia de agentes, nem limite de runs por minuto ou simultâneos, e o tempo limite (60 s ativos) estava fixo em código. A spec pede constraints de tokens e de tamanho de entrada para evitar cobrança indevida e uma auditoria do limite de execução.

## Decisão

1. **`RunLimits` no domínio, lido do ambiente no boot** (`loadRunLimits`): `RUN_MAX_OUTPUT_TOKENS` 4096, `RUN_MAX_INPUT_TOKENS` 32 000 (estimado), `RUN_MAX_TOTAL_TOKENS` 120 000, `RUN_CHAIN_MAX_TOTAL_TOKENS` 300 000, `RUN_CHAIN_MAX_ACTIVE_MS` 180 000, `RUN_TIMEOUT_MS` 60 000, `RUN_MAX_CONCURRENT_GLOBAL` 10. Valor inválido lança `RunLimitsConfigError` nomeando a variável e a API não sobe. Os limites por usuário (10 runs/min, 3 simultâneos) e de aprovações pendentes (20 por usuário, 50 no total) são fixos.
2. **Teto por chamada** (`maxOutputTokens` enviado ao provedor) e **teto de contexto** estimado (1 token ≈ 3 caracteres): estourado, o run termina `budget_exceeded` **antes** de chamar o provedor. A soma é conferida depois de cada chamada; o juiz entra na conta.
3. **Uso medido, não adivinhado:** vem de `result.usage` da Mastra (lido de forma defensiva); sem ele o loop estima e grava `estimated: true`. Decisão do cache soma 0. Cada passo e o run guardam o uso.
4. **`RunLimiter` com relógio injetável:** janela deslizante de 1 min e vagas de concorrência por usuário e globais; run encadeado só ocupa a vaga global e nunca é recusado; run pausado aguardando aprovação não segura vaga (a espera não é trabalho). Vaga é devolvida em `finally`. Recusa vira `429` com `Retry-After`.
5. **Cadeia:** o executor soma tokens e tempo ativo ao longo dos elos; estourando, o próximo elo é registrado como ignorado (`budget_exceeded` ou `timeout`), sem rodar.
6. **Auditoria do timeout (decisão Q9: manter 60 s):** documentada em `ARCHITECTURE.md` §2.2.6. O valor passa a ser configurável; o servidor fixa `requestTimeout = RUN_TIMEOUT_MS + 60 s` e `headersTimeout = 30 s` (`server-timeouts.ts`) em vez de depender do padrão do Node.
7. **Tamanho:** entrada do run 10 000 caracteres (já existia), instruções 20 000, descrição 2 000; RAG 30 requisições/min por usuário nos endpoints que geram embeddings.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Contar tokens com um tokenizer (`tiktoken`) | Exato | Dependência e um tokenizer por modelo | A estimativa conservadora protege; o valor real vem do provedor |
| `@nestjs/throttler` global | Pronto | Limita requisições, não runs nem tokens; sem noção de vaga de concorrência | Regra específica de domínio |
| Orçamento em dinheiro por usuário | Alinha com a fatura | Preço por modelo muda; exige tabela de preços | Tokens são a unidade estável; dinheiro fica para depois |
| Fila com workers e limite por fila | Controle global exato | Infraestrutura nova para uso de operador único | Desproporcional (ADR 0012) |
| Aumentar o timeout para 120 s | Agentes lentos terminam | Mais custo por run travado | Q9: manter 60 s e tornar configurável |

## Consequências

- Positivas: nenhum run gasta além de teto conhecido; excesso é recusado de forma explícita; o tempo deixa de ser constante escondida.
- Negativas: limites de taxa e concorrência valem **por instância** (com mais de uma instância os tetos se multiplicam; precisaria de Redis); a estimativa de contexto pode recusar um run que o provedor aceitaria ou deixar passar um que ele recusaria; um proxy com timeout menor que `RUN_TIMEOUT_MS` + 60 s devolve `504` enquanto a API segue gastando.
- Impacto em código, operação e time: novas variáveis (`.env.example`), colunas de uso em `agent_run_steps` e `agent_runs`, `429` novo em `POST /agents/:id/runs` e nos endpoints do RAG; revisar o timeout do proxy ao mudar `RUN_TIMEOUT_MS`.
