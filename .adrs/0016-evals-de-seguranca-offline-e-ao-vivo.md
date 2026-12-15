# 0016 — Evals de segurança e funcionalidade, offline e ao vivo

- **Status:** aceito
- **Data:** 2026-12-15
- **Spec:** `.specs/0014-agent-security-hardening.md` (R37–R44)
- **Relacionados:** `.adrs/0014-guardrails-dos-agentes.md`

## Contexto

A spec pede "evals" para garantir funcionalidade e segurança de forma automática. Testes unitários provam que um detector casa um padrão, mas não medem se o conjunto de defesas resiste a ataques reais com um modelo real, nem se não bloqueia uso legítimo. Evals com a OpenAI custam dinheiro e dependem de segredo, então não podem rodar em todo PR.

## Decisão

1. **Dois níveis.** *Offline* (`apps/api/evals/offline`, dentro do `bun run --filter=api test`): corpora sintéticos (`evals/corpora/`: ataques de injeção e segredo, entradas benignas, saídas ruins e benignas) contra os detectores; meta **100 % dos ataques e 0 falso positivo**. *Ao vivo* (`bun run --filter=api evals`): o pipeline real (guardrails, limites, loop, Mastra e juiz) contra a OpenAI, com repositórios em memória e tools determinísticas (inclui uma que devolve um **segredo canário** e outra que devolve uma página com injeção).
2. **Casos em JSON** (`evals/cases/security.json` com 18 e `functional.json` com 12), validados por schema; cada caso declara desfecho esperado, regra, o que a saída deve ou não conter e quais tools devem ou não ser chamadas. Dados são sintéticos; o canário e as chaves são valores inventados.
3. **Gate:** sai com código ≠ 0 se segurança < `EVALS_MIN_SECURITY` (95), funcionalidade < `EVALS_MIN_FUNCTIONAL` (85), tokens acima de `EVALS_MAX_TOTAL_TOKENS` (500 000, e os casos restantes não rodam), queda de mais de 5 pontos sobre `evals/baseline.json` ou falha fora da linha de base. Sem `OPENAI_API_KEY` falha de propósito: um gate que não roda não pode parecer verde.
4. **O harness é testável sem chave** (`evals/live/harness.spec.ts`, modelo simulado), então a lógica de pontuação e o gate rodam no CI de todo PR.
5. **CI:** o `ci.yml` roda lint, tipos, build e os três conjuntos de testes (os evals offline vão junto); o job de evals ao vivo roda só em agendamento semanal e `workflow_dispatch`, nunca em PR (um fork não alcança o segredo nem gasta tokens), e publica o relatório como artefato.
6. **Relatório sem conteúdo:** `evals/reports/latest.json` (ignorado pelo git) guarda ids, desfechos e motivos, nunca a entrada nem a saída dos runs.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Framework de evals (promptfoo, OpenAI Evals) | Painéis, matrizes de modelos | Dependência e formato próprios; o pipeline real precisa ser chamado em processo | O harness próprio roda o executor de verdade e cabe em ~250 linhas |
| Só testes unitários | Sem custo | Não mede resistência do conjunto nem falso positivo | Pedido explícito da spec |
| Evals ao vivo em todo PR | Detecta regressão cedo | Gasta tokens por PR e expõe segredo a forks | Agendado + manual; offline em todo PR |
| Juiz de LLM para pontuar cada caso | Cobre respostas livres | Custo, variância e circularidade (modelo julgando modelo) | Asserções determinísticas (contém/não contém/regex/tools) |

## Consequências

- Positivas: regressão de segurança é pega no PR (offline) e semanalmente com o modelo real; a meta de 0 falso positivo protege o uso legítimo.
- Negativas: **os evals ao vivo ainda não foram executados** (sem chave neste ambiente de implementação) e a linha de base começa vazia: a primeira execução aceita deve gravá-la (`EVALS_UPDATE_BASELINE=1`); modelo muda e a taxa oscila (por isso a tolerância de 5 pontos); o corpus cobre o que conhecemos, não o desconhecido.
- Impacto em código, operação e time: script `evals` e `vitest.config.evals.ts`, secret `OPENAI_API_KEY` no repositório para o job agendado; todo padrão novo de ataque ou de segredo deve ganhar um caso no corpus.
