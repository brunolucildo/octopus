# Plano — Modo de aprovação dos agentes (run pausado até o operador decidir)

- **Status:** implementado, com pendências (2026-12-14): fatias 1–7 concluídas e verificadas (lint, tipos, build, 531 unitários + 140 e2e na API, 233 no app, migrations num Postgres descartável); pendentes: run real na OpenAI, conferência no navegador (375/768/1280 e teclado), commit e push (sem `.git`)
- **Slug:** `agent-approval-mode`
- **Spec:** `.specs/0013-agent-approval-mode.md` (status `pronta`; D1 e D2 confirmadas em 2026-12-14)
- **Data:** 2026-12-14

## Contexto

Hoje o `RunAgentUseCase` monta o loop e o `AgentLoop` executa, sem revisão, todas as tools que o modelo pede (até 5 por iteração), dentro de um pedido HTTP síncrono. O run só é gravado quando termina (`completed`/`failed`) e a máquina de estados é fechada (`reasoning → acting` direto). O operador só vê o que aconteceu **depois** (painel de passos, spec 0009). Em agentes com `run_command`, `remember`, `web_search` ou em cadeias (trigger `agent`), isso é efeito real sem ninguém olhando.

## Objetivo

Um booleano `requiresApproval` por agente, com toggle na UI. Com ele ligado, nenhuma tool executa sem aprovação: o run pausa em `awaiting_approval` com a proposta de tool calls, o operador aprova (executa exatamente o mostrado) ou rejeita (o run falha com `rejected`). Agentes sem o campo ligado não mudam em nada.

## Não-objetivos

Os da spec §1 "Fora do escopo": modo plano completo, aprovação seletiva por tool, edição da entrada, rejeição devolvida ao modelo, autenticação e "quem aprovou", notificações/polling, retomada após reinício, contador de pendências na lista de agentes (Could R21), teto de pendentes (Q5).

## Usuários e permissões

Operador único, sem autenticação (premissa do produto). Qualquer cliente que alcance a API pode aprovar; isso é limitação documentada, não barreira de segurança (spec §9). Isolamento: o run só aceita decisão pelo agente dono (`/agents/:id/runs/:runId/...`, 404 se o run for de outro agente).

## Fluxos e estados

Os da spec §5. Máquina de estados do loop ganha `reasoning → awaiting_approval → acting | failed`. Status do run: `awaiting_approval` é o único não terminal persistido. Desfechos novos: `rejected`, `approval_expired`, `interrupted`.

## Requisitos

R1–R22 da spec (Must: R1–R18; Should: R19–R20; Could: R21; Won't: R22). Os critérios de aceite estão na spec §4.4 e §6 e não são repetidos aqui.

## Contratos de dados

| Onde | Mudança |
| --- | --- |
| `agents` | `requires_approval boolean not null default false` |
| `agent_runs` | `requires_approval boolean not null default false`; `status` ganha `awaiting_approval`; `stop_reason` passa a **anulável** (nulo só no pendente) e ganha `rejected`, `approval_expired`, `interrupted`; checks `agent_runs_outcome_consistent` e `agent_runs_stop_reason_consistent` recriados para admitir o pendente |
| `agent_run_steps` | `approval jsonb null` = `{ status: 'pending'\|'approved'\|'rejected'\|'expired'\|'interrupted', requestedAt, decidedAt, reason }` |
| API `Agent` | `requiresApproval: boolean` |
| API `Run` | `requiresApproval`, `status` com `awaiting_approval`, `stopReason` anulável; `RunStep.approval` |
| API nova | `POST /agents/:id/runs/:runId/approve`, `POST /agents/:id/runs/:runId/reject` (`{ reason? }`) |

PII/retenção: a proposta, a entrada das tools e o motivo da rejeição seguem a regra dos passos (redigidos com `redactSecrets`, retidos até o agente ser removido). Não entram em log.

## Integrações

Nenhuma externa nova. O modelo e as tools continuam sendo chamados como hoje; o único efeito é **quando** as tools rodam. Falhas: gravação do run pendente falha → `500`, nada executa, loop descartado; reconciliação na subida falha → API sobe e decisão sobre run sem loop vivo vira `409` + `interrupted`.

## Decisões e premissas

Decisões da spec (D1 loop pausado em memória; D2 requisições síncronas até o próximo desfecho) valem. Decisões de desenho **além da spec**, a registrar no ADR:

1. **Duas migrations, não uma.** `ALTER TYPE ... ADD VALUE` não pode ser usado (inclusive num `CHECK`) na mesma transação em que o valor é criado, e o drizzle-kit aplica cada migration numa transação. Migration A: só os valores novos dos enums `run_status` e `run_stop_reason`. Migration B: colunas, `stop_reason` anulável e os checks novos. Valores de enum não são removíveis no Postgres; o rollback deixa os valores (inofensivos).
2. **Sessão de run em memória (`RunSession`)** que encapsula o loop em andamento: `start()` e `resume(outcome)` devolvem um **segmento** `paused | finished`. `POST /runs`, `approve` e `reject` esperam o segmento. O `RunAgentUseCase` deixa de ser o dono do `Promise.race` com o timeout e delega à sessão.
3. **Registro de pendentes (`PendingApprovals`)**: `Map<runId, { session, agent, depth, origin, requestedAt }>` + temporizador de 24 h (`unref`). `take(runId)` é síncrono e atômico (JS monothread): quem tirar a sessão do mapa ganha a decisão; o outro recebe `409` (R11). Complemento no banco: a atualização do run é *compare-and-set* (`where status = 'awaiting_approval'`).
4. **Tempo ativo:** classe de domínio `ActiveTimeBudget` (relógio injetável): `start`, `pause`, `resume`, `remaining`, `consumed`. O temporizador de 60 s é rearmado com o restante a cada retomada; `durationMs` do run = `consumed`. `RunTrace` ganha `pauseClock`/`resumeClock` para que a `durationMs` do **passo** também não inclua a espera.
5. **Classificar antes de executar.** O `AgentLoop` separa, por chamada, `executável | recusada` (limite por iteração, tool não liberada, entrada inválida pelo Zod e, só em modo aprovação, entrada grande demais para revisão). Sem aprovação o resultado observável é idêntico ao de hoje (a validação é pura). Com aprovação e ao menos uma executável: grava as recusadas como observação, move para `awaiting_approval` e espera o `ApprovalGate`.
6. **O que se mostra é o que executa:** em modo aprovação, a proposta em `toolCalls[].input` é a serialização do **dado já validado pelo schema da tool** (`parsed.data`, com defaults aplicados e chaves desconhecidas removidas), que é exatamente o que vai ao `execute`; hoje o passo grava a entrada crua do modelo. A regra de 2 000 caracteres mede esse texto depois de `redactSecrets`.
7. **Ordem das observações:** as recusadas são gravadas na pausa (a UI precisa vê-las); depois da decisão, as observações do passo são reordenadas pela ordem das chamadas pedidas (`trace.orderObservations`), de modo que o histórico do modelo e o passo fiquem como numa execução normal.
8. **Persistência do pendente e da decisão:** `RunsRepository` ganha `update(run)` (transação: atualiza `agent_runs` com a guarda de status e substitui os passos do run por *delete + insert*) e `findAwaitingApproval()`. `create` continua servindo ao primeiro registro (pendente ou terminal).
9. **Reconciliação na subida** (`PendingRunsReconciler`, `OnApplicationBootstrap`): marca os pendentes como `failed`/`interrupted`. Erro dela é logado e engolido.
10. **Remover agente** chama `PendingApprovals.discardForAgent(agentId)` depois do `delete`: resolve o portão com `discarded` (o loop sai sem persistir) e limpa os temporizadores.
11. **Cadeia:** a sessão guarda `agent`, `depth` e `origin`; `approve` agenda o encadeamento com o mesmo método usado hoje (`scheduleChain`) quando o run termina `completed`.
12. **ADR 0010** (próximo número livre na hora; a spec 0012 também reserva ADRs): run pausado, tempo ativo, expiração e reinício, alternativa descartada (retomada por reconstrução do histórico).

Premissas e dúvidas (da spec §11, todas não bloqueantes): Q1 modo plano completo, Q2 rejeição encerra o run, Q3 prazo 24 h e teto 2 000, Q4 descoberta de pendentes encadeados, Q5 teto de pendentes.

## Abordagem

Fatias verticais; cada uma deixa `lint`, `check-types` e os testes da fatia verdes, e o comportamento dos agentes sem aprovação intacto.

1. **Domínio (puro).** `Agent.requiresApproval`; `RUN_STATUSES` + `awaiting_approval`; `STOP_REASONS` + 3; `LOOP_STATES` + `awaiting_approval` e a tabela de transições; tipo `StepApproval` em `RunStep`; `Run.requiresApproval`, `stopReason: StopReason | null`; constantes `RUN_APPROVAL_TTL_MS` e `APPROVAL_REASON_MAX_LENGTH`; `ActiveTimeBudget`; `isReviewableInput`; `RunTrace`: transição para `awaiting_approval`, `markApproval(...)`, `orderObservations`, `pauseClock`/`resumeClock`, `fail` com os motivos novos; erros `RunNotAwaitingApprovalError`, `RunApprovalAgentInactiveError`. Testes de tabela e de limites.
2. **Persistência e campo do agente.** `schema.ts`; migrations A e B (`bun run --filter=api db:generate`, conferindo o SQL gerado, e ajustando os checks à mão se o drizzle-kit não os recriar); `DrizzleAgentsRepository` (campo); `DrizzleRunsRepository` (campos novos, `update`, `findAwaitingApproval`, `toStep` com `approval`); `agent.schemas.ts` e `agents.controller.ts` (`requiresApproval` em create/patch/response). Extrair o `InMemoryRunsRepository` do e2e para `test/support/in-memory-runs.repository.ts` com os métodos novos e atualizar `in-memory-agents.repository.ts`. E2E: R1.
3. **Loop.** `application/ports/approval-gate.ts`; `AgentLoop` classifica, pausa e retoma (R3, R4, R5, R6, R7) sem mudar o comportamento sem portão. Testes: contador de `execute` = 0 antes da decisão, lote misto, entrada de 2 000 vs. 2 001, ordem das observações, rejeição, expiração, `single_shot` e sem tools (sem pausa), regressão de `agent-loop.spec.ts`.
4. **Casos de uso e ciclo de vida.** `RunSession`, `PendingApprovals`, `ApproveRunUseCase`, `RejectRunUseCase`, `PendingRunsReconciler`; refatorar `RunAgentUseCase` para usar a sessão (gravar o pendente, devolver na pausa, `update` ao decidir, `scheduleChain` com a profundidade preservada, tempo ativo); `DeleteAgentUseCase` descarta pendentes; logs `agent.run.approval.*`. Testes: concorrência (dois `approve`), expiração com relógio simulado e decisão tardia sem temporizador, reconciliação (incluindo falha), agente inativo/removido, falha ao gravar o pendente, cadeia A→B com aprovação, `run-agent-chain.spec.ts` e `run-agent-loop.spec.ts` sem mudar expectativa (R12, R13, R17).
5. **HTTP.** Rotas `approve` (200) e `reject` (200, corpo estrito `{ reason? }`), schemas Zod, `mapError` (`404`/`409`/`400`), `toResponse`/`toStepResponse` com os campos novos, Swagger. E2E: R4, R5, R11, R12, R13 e os erros.
6. **App.** `features/agents` (types, `form.ts`, `agent-form-sheet.tsx`, interruptor de salvar na hora com atualização otimista e rollback na lista e no detalhe, seguindo `AgentStatusSwitch`/`useSetAgentStatus`; dica quando `single_shot` ou sem tools); `features/runs` (schema Zod com `awaiting_approval` e `approval`, rótulos pt-BR com fallback, `useApproveRun`/`useRejectRun` que semeiam `["run-detail", …]` e invalidam a lista, badge e ação "Revisar" no `runs-list`, painel de revisão no `run-steps-sheet` cruzando `toolId` com o catálogo de `GET /tools` já usado em `allowed-tools-field.tsx`, aviso no `run-agent-card`). Ler `DESIGN.md`/`DESIGN_SYSTEM.md` antes; conferir 375/768/1280. Testes com `fetch` falso (R2, R14–R16).
7. **Documentação e ADR 0010** (R20): `ARCHITECTURE.md` (§2.2.1 estados/paradas, §2.3, §4.3, limitação de segurança), `BUSINESS.md` (vocabulário e regra de produto), `AGENTS.md`, `DEVELOPMENT.md`, `TESTING.md`, `QA.md`, `OBSERVABILITY.md`; atualizar o status da spec.

## Arquivos/áreas afetadas

- `apps/api/src/modules/agents/domain/{agent.ts,run.ts,agent-loop-state.ts,run-trace.ts,errors.ts}` (+ specs); novos `domain/{approval.ts,active-time-budget.ts}` (+ specs)
- `apps/api/src/modules/agents/application/{agent-loop.ts,run-session.ts,pending-approvals.ts,pending-runs-reconciler.ts}`; `ports/{approval-gate.ts,runs.repository.ts}`; `use-cases/{run-agent.use-case.ts,delete-agent.use-case.ts,approve-run.use-case.ts,reject-run.use-case.ts}` (+ specs)
- `apps/api/src/modules/agents/infrastructure/{drizzle-agents.repository.ts,drizzle-runs.repository.ts}`
- `apps/api/src/modules/agents/interface/http/{agent.schemas.ts,agents.controller.ts,agent-runs.controller.ts}`, `agents.module.ts`
- `apps/api/src/db/schema.ts`, `apps/api/drizzle/<migration A e B>`
- `apps/api/test/{support/in-memory-runs.repository.ts,support/in-memory-agents.repository.ts,agents.e2e-spec.ts,agent-runs.e2e-spec.ts}`
- `apps/app/src/features/agents/{types.ts,form.ts,hooks.ts,components/agent-form-sheet.tsx,components/agents-list.tsx,components/agent-detail-sheet.tsx}` + novo `components/agent-approval-switch.tsx`
- `apps/app/src/features/runs/{types.ts,api.ts,hooks.ts,components/{runs-list,run-steps-sheet,run-step-item,run-parts,run-agent-card}.tsx}` + novo `components/run-approval-panel.tsx`
- `apps/app/src/routes/agents-page.spec.tsx` e specs das features
- `.docs/*`, `.adrs/0010-run-pausado-aguardando-aprovacao.md`, `.specs/0013-agent-approval-mode.md` (status)

## Estratégia de testes

- **Unitário (API):** transições da máquina de estados (válidas e inválidas, incl. saídas de `awaiting_approval`); `ActiveTimeBudget`; `isReviewableInput` (2 000 / 2 001); `RunTrace` (aprovação, ordem das observações, relógio pausado); `AgentLoop` com portão falso e tools com contador de `execute`; `RunAgentUseCase`/`ApproveRunUseCase`/`RejectRunUseCase` (concorrência, expiração, tardia sem temporizador, inativo, removido, falha ao gravar o pendente, reconciliação, cadeia com profundidade); log sem conteúdo (texto sentinela). Relógio e temporizadores simulados (`vi.useFakeTimers`), sem rede.
- **Integração/E2E (API, repositórios em memória):** `requiresApproval` em `/agents`; `POST /runs` devolvendo `awaiting_approval`; `approve`/`reject` com `200`/`400`/`404`/`409`; `409` duplo; encadeamento A→B; regressão das specs 0001–0012 sem mudar expectativa.
- **Unitário/integração (app, Vitest + Testing Library, `fetch` falso):** campo e interruptor (PATCH só com `requiresApproval`, rollback), badge e "Revisar", painel de revisão (aprovar, rejeitar com motivo, `409`/`404`/rede), card de rodar, rótulos com fallback.
- **Manual:** com Postgres e `OPENAI_API_KEY`: aplicar as duas migrations, ligar o toggle num agente com `get_temperature`, rodar, revisar e aprovar; rejeitar; reiniciar a API com run pendente e conferir `interrupted`; 375/768/1280 e teclado. O que faltar fica registrado como pendência (como nas specs 0008, 0010 e 0011).
- **Gates:** `bun run lint`, `bun run check-types`, `bun run build`, `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`.

## Riscos e rollback

- **Risco:** refatorar o `RunAgentUseCase` e o `AgentLoop` quebra o caminho dos agentes sem aprovação (o de maior uso). *Mitigação:* classificar sem alterar a semântica, suítes 0003/0007/0008/0010 sem mudar expectativa, e a fatia 3 só avança com a regressão verde.
- **Risco:** migration com `ADD VALUE` e checks no mesmo passo falha. *Mitigação:* duas migrations (decisão 1); validar num Postgres real (container já usado nas specs 0010/0011) antes de dar a fatia 2 por concluída, ou registrar como pendência.
- **Risco:** enum `status` novo quebra o app antigo em cache. *Mitigação:* o app e a API saem no mesmo corte; o app tem rótulo de fallback.
- **Risco:** pendentes se acumulam na memória por até 24 h. *Mitigação:* prazo, `unref` nos temporizadores, descarte ao remover o agente; teto fica em Q5.
- **Como reverter:** o toggle nasce desligado, então reverter o código e/ou manter o campo `false` devolve o comportamento atual. Migrations: nova migration que remove as colunas e recria os checks antigos depois de converter/remover runs `awaiting_approval`; os valores novos dos enums permanecem (o Postgres não os remove).

## Critério de pronto

- [x] Todos os requisitos Must (R1–R18) com teste automatizado ou verificação manual registrada.
- [x] Nenhuma chamada a `execute` antes da decisão em nenhum teste de agente com aprovação (manual, encadeado, `search_knowledge` forçada, memória).
- [x] Suítes das specs 0001–0012 passam (só mudaram fixtures com `requiresApproval`/`approval` e os nomes de interruptor em 3 testes de `agents-page.spec.tsx`, que agora têm dois interruptores por agente).
- [x] `bun run lint`, `bun run check-types`, `bun run build` e os testes (API unitário e e2e, app) executados e verdes, ou falhas pré-existentes registradas (o teste intermitente de `agents-page.spec.tsx` já é conhecido).
- [x] Migrations A e B aplicadas num Postgres real, ou a pendência registrada.
- [x] ADR criado (numerado 0012, pois o 0010 já existia); `.docs` atualizados; status da spec e deste plano atualizados.
- [ ] Verificação manual no navegador (375/768/1280, teclado) feita ou registrada como pendência.

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Q1 — Modo plano completo e aprovação só de tools `sensitive`/por tool como evolução? (default: fora deste corte) | Menos fricção em agentes de 5 iterações; exigiria nova spec | Não | Produto |
| Q2 — Rejeitar encerra o run (default) ou volta ao modelo como observação? | Muda o loop e o número de pausas | Não | Produto |
| Q3 — Prazo de 24 h e teto de entrada de 2 000 caracteres adequados? | Entrada maior é recusada em vez de aprovada | Não | Produto/engenharia |
| Q4 — Como descobrir runs encadeados pendentes sem notificação? (default: ao abrir o detalhe do agente) | Risco de expirar sem ser visto | Não | Produto |
| Q5 — Teto de pendentes por agente? (default: sem teto) | Memória acumulada | Não | Engenharia |
| Migration A/B validada em Postgres real neste ambiente? | Sem banco real, fica como pendência de verificação | Não | Engenharia |
