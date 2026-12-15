# Plano 0007 — Tools OpenAI/comando/Google e trigger `agent`

- **Spec:** `.specs/0007-agent-tools-and-agent-trigger.md` · **ADR:** `.adrs/0005-tools-openai-comando-google-e-trigger-agente.md`
- **Status:** em implementação (2026-12-10)

## Fatias
1. Tools `ask_openai` e `run_command` (ports, adapters, testes sem rede/processo). **Feita.**
2. `web_search` (port, tool, adapter Tavily; antes `google_search`, descartada: o Google exige JavaScript e a Custom Search API está fechada a novos clientes). **Feita.**
3. Trigger `agent` na API: schema, validação (self/inativo/ciclo), `triggeredByRunId`, migration, encadeamento em segundo plano. **Feita.**
4. App: opção "Agente" + dropdown de agentes ativos, detalhe, rótulo de origem, aviso de tool sensível. **Feita.**
5. Gates, docs, ADR. **Ver relatório.**

## Rollback
Remover as tools do `StaticToolRegistry`; trigger `agent` é jsonb (dados antigos continuam válidos); migration só adiciona coluna anulável.
