# Plano — Interruptor ativo/inativo do agente

- **Status:** implementado (app)
- **Slug:** `agent-status-toggle`
- **Spec:** — (tarefa pequena; sem mudança de contrato da API)
- **Data:** 2026-12-09

## Contexto
Ativar/desativar um agente exigia abrir Editar, trocar o status e salvar.

## Objetivo
Um interruptor na linha da lista e no cabeçalho do detalhe que salva na hora (`PATCH /agents/:id` só com `status`).

## Não-objetivos
Ação em lote, alterar a API, confirmação antes de desativar.

## Abordagem
- `components/ui/switch.tsx` (Radix, já em `radix-ui`) e `AgentStatusSwitch`.
- `useSetAgentStatus`: atualização otimista da lista e do detalhe, rollback se a API recusar, toast de erro.
- Lista: o interruptor é irmão do botão da linha (botão dentro de botão é inválido), em coluna própria alinhada ao cabeçalho.

## Testes
- App: alternar pela lista (só `status` no PATCH, sem abrir o painel), pelo detalhe (botão de rodar acompanha) e rollback com aviso em erro.
- Manual: navegador (desktop e 375 px) com `PATCH` simulado para não alterar dados reais.

## Critério de pronto
- [x] lint, tipos, testes e build passam.
