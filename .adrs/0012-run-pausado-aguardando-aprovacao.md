# 0012 — Run pausado aguardando aprovação (loop em memória)

- **Status:** aceito
- **Data:** 2026-12-14
- **Spec:** `.specs/0013-agent-approval-mode.md`
- **Plano:** `.plans/0013-agent-approval-mode-plan.md`
- **Relacionados:** `.adrs/0006-loop-do-agente-fora-da-mastra.md` (o loop e o `ReasoningModel`), `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md` (política de acesso), `.adrs/0010-cache-de-duas-camadas-dos-agentes.md` (decisões do cache também passam pelo portão)

## Contexto

Agentes com tools podem agir fora do modelo (`run_command`, `web_search`, `ask_openai`, escrita de memória). A spec 0013 pede um modo, ligado por agente, em que **nada executa sem o operador ver e aprovar** o que o modelo propôs, no estilo do "modo plano". O run precisa poder esperar por horas sem segurar uma conexão aberta e sem que o 60 s de timeout (spec 0008) o mate enquanto espera.

Duas decisões já estavam fixadas na spec: o loop pausado fica **em memória** (D1) e `POST /runs`, `approve` e `reject` respondem **de forma síncrona até o próximo desfecho**, terminal ou nova pausa (D2).

## Decisão

1. **Portão antes de Agir.** `AgentLoop` ganha um `ApprovalGate` opcional. Com ele, as chamadas pedidas são classificadas (`executável | recusada`) **antes** de qualquer `execute`; recusas por regra (limite de 5 por iteração, tool não liberada, entrada inválida no Zod, entrada com mais de 2 000 caracteres depois de `redactSecrets`) viram observação e **não pausam**. Havendo ao menos uma executável, o passo é gravado com a proposta, o estado vai a `awaiting_approval` (`reasoning → awaiting_approval → acting | failed`) e o loop espera a decisão. Sem o portão o comportamento é idêntico ao anterior.
2. **O que se mostra é o que executa.** Em modo aprovação a proposta (`toolCalls[].input`) é a serialização do dado **já validado pelo schema da tool** (defaults aplicados, chaves desconhecidas removidas), que é exatamente o que vai ao `execute`. O gate vale para **todas** as tools, sensíveis ou não. A aprovação é **por iteração**.
3. **Sessão em memória (`RunSession`).** Encapsula o loop em andamento e devolve um *segmento* `paused | finished`. `POST /runs`, `approve` e `reject` esperam o segmento. O run pendente é **gravado** (`status = awaiting_approval`, `stop_reason = null`, sem `output`/`error`) para ser visível e listável, mas a continuação vive só no processo.
4. **Registro de pendentes (`PendingApprovals`).** `take(runId)` é síncrono e atômico: quem tira a sessão do mapa ganha a decisão; o outro recebe `409`. No banco, `RunsRepository.update` é *compare-and-set* (`where status = 'awaiting_approval'`) e troca os passos por delete + insert na mesma transação.
5. **Tempo ativo.** `ActiveTimeBudget` (relógio injetável) conta só o tempo em que o loop trabalha; o temporizador de 60 s é rearmado com o restante a cada retomada, e `durationMs` do run e do passo **não** inclui a espera. A espera tem prazo próprio de 24 h (`RUN_APPROVAL_TTL_MS`, temporizador com `unref`): vencido, o run termina `failed` com `approval_expired`.
6. **Reinício = interrupção.** Como o loop não sobrevive ao processo, `PendingRunsReconciler` (`OnApplicationBootstrap`) marca todo pendente como `failed` / `interrupted`; erro da reconciliação é logado e engolido (a API sobe). Decisão sobre run sem loop vivo vira `409` e grava `interrupted`. Remover o agente descarta os pendentes dele (`discardForAgent`).
7. **Rejeição encerra o run** (`failed`, `stopReason = rejected`, motivo opcional de até 500 caracteres no passo). Aprovar um agente que foi desativado nesse meio-tempo é `409` ("Ative o agente para aprovar o run."); rejeitar é sempre possível.
8. **Duas migrations, e `CHECK` comparando `status::text`.** `ALTER TYPE … ADD VALUE` não pode ser usado, nem num `CHECK`, na mesma transação em que o valor nasce. O `drizzle-kit migrate` aplica **todas as migrations pendentes numa só transação**, então separar em dois arquivos não basta num banco que já tinha o enum: o primeiro teste num banco existente falhou com "unsafe use of new value". Por isso o `CHECK` compara `"status"::text = 'awaiting_approval'`, que não usa o valor novo do enum. Ainda assim os valores novos ficam numa migration à parte. A primeira só adiciona valores aos enums `run_status` e `run_stop_reason`; a segunda cria `agents.requires_approval`, `agent_runs.requires_approval`, `agent_run_steps.approval` (jsonb), torna `stop_reason` anulável e recria os `CHECK`s. O `CHECK` do ramo `completed` exige `stop_reason is not null` explicitamente: com a coluna anulável, `NULL = 'goal_achieved'` seria `NULL` e o Postgres aceitaria a linha (descoberto ao testar contra um Postgres real).
9. **Extração do `RunExecutor`.** A orquestração (montar run, gravar, encadear, logar) saiu do `RunAgentUseCase` para um serviço compartilhado com `ApproveRunUseCase`/`RejectRunUseCase`, para o caminho de aprovar ser o mesmo código do caminho normal (incluindo o encadeamento por trigger `agent`, que só dispara quando o run termina `completed`).
10. **Logs sem conteúdo:** `agent.run.approval.requested|approved|rejected|expired|interrupted` carregam só `runId`, `agentId`, `iteration`, `toolIds` e `count`; nunca entrada de tool, saída ou motivo da rejeição.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Retomar por reconstrução do histórico (reexecutar o loop a partir dos passos gravados) | Sobrevive a reinício; sem estado em memória | O modelo é reinvocado e pode propor outra coisa: **o que foi aprovado deixa de ser o que executa**; precisa serializar tudo (observações, memória, notas do run) | Quebra a garantia central da feature; decisão D1 da spec |
| Aprovação assíncrona (`POST /runs` devolve `202` e a pessoa faz *polling*) | Sem conexão longa | Muda o contrato de `POST /runs` para todos os agentes; mais estados no app | Decisão D2: manter o contrato síncrono e só acrescentar o desfecho `awaiting_approval` |
| Fila durável (BullMQ) com *workers* | Sobrevive a reinício e escala | Nova dependência e infraestrutura para um uso de operador único | Desproporcional; o sistema roda em processo único |
| Aprovar uma vez por run (e não por iteração) | Menos cliques | Iterações seguintes executam tools que a pessoa nunca viu | A spec exige que nada rode sem revisão |
| Uma migration só | Menos arquivos | Falha no Postgres ao usar o valor novo do enum na mesma transação | Duas migrations |

## Consequências

- Positivas: o operador vê exatamente o que será executado e nada roda antes; agentes sem aprovação mantêm o comportamento e o desempenho atuais; a espera não consome o orçamento de 60 s; decisão concorrente tem um vencedor só (memória + banco).
- Negativas: **reiniciar a API perde a continuação** dos runs pendentes (viram `interrupted`; é preciso rodar de novo); com mais de uma instância da API um pendente só pode ser decidido na instância que o criou (limite já conhecido do cache em §2.2.4 e do encadeamento); `POST /runs` e `approve` seguram a conexão até o próximo desfecho (até 60 s de tempo ativo).
- **Limitação de segurança:** a aprovação é uma **revisão humana, não uma fronteira de segurança**. Uma tool sensível aprovada executa com os mesmos poderes de hoje (`run_command` continua sem sandbox, ADR 0005); o que a feature garante é ordem (ver antes de executar), não contenção. Não há autenticação no produto, então qualquer um que alcance a API pode aprovar.
- Impacto em código, operação e time: novo estado de loop, três `stopReason`, um status de run, três colunas, endpoints `approve`/`reject`, painel de revisão e interruptor no app. Antes de subir a versão: `bun run --filter=api db:migrate`.
