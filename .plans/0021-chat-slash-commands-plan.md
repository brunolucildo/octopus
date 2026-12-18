# Plano — Slash commands no chat

- **Status:** concluído (2026-12-17: R1–R15 entregues, gates verdes; QA no navegador pendente — roteiro em `.docs/QA.md`)
- **Slug:** chat-slash-commands
- **Spec:** `.specs/0021-chat-slash-commands.md`
- **Data:** 2026-12-17

## Contexto

O campo do `/chat` (spec 0019) é um `Textarea` simples: toda mensagem vai ao Jev. Não há atalhos para ações da tela.

## Objetivo

Digitar `/` abre um popup filtrável de comandos (↑/↓, Enter/Tab completam, Esc fecha); um comando completo (`/limpar`, `/agentes`, `/ajuda`) é executado localmente, sem chamar `POST /chat`.

## Não-objetivos

API, contrato SSE, Jev, argumentos de comando, comandos vindos do servidor, cancelamento de run no servidor.

## Requisitos

R1–R15 da spec (mesmos IDs e critérios).

## Abordagem (fatias verticais)

1. **Catálogo e funções puras** — R1, R2, R7, R8, R14: `features/chat/commands.ts` (`CHAT_COMMANDS`, `commandToken`, `filterCommands`, `parseLocalCommand`, `helpText`) + `commands.spec.ts`.
2. **`useChat`** — R7, R11: `clear()` (aborta, restaura `busy`/`formError`, esvazia) e `addLocalMessage()`; novo tipo `SystemMessage`.
3. **Popup + integração no `ChatPage`** — R1–R6, R9–R13: componente `CommandPopup` (listbox), `Textarea` como combobox, teclado, IME, `canSend` por comando local, execução dos comandos, `liveStatus` robusto à mensagem local; testes em `chat-page.spec.tsx`.
4. **Registro** — R15: `.docs/DESIGN.md`, `.docs/QA.md`; spec/plano concluídos.

## Arquivos/áreas

`apps/app/src/features/chat/{commands.ts,commands.spec.ts,use-chat.ts,components/command-popup.tsx}`, `apps/app/src/routes/chat-page.tsx`, `chat-page.spec.tsx`, `.docs/`.

## Riscos

`busy` não restaurado ao abortar (tratado em `clear`); conflito de teclas (só intercepta com popup aberto, fora de IME); z-index da Palmeirinha (popup `z-50`). Rollback: reverter o commit (mudança só no app).

## Critério de pronto

Gates `lint`, `check-types`, `build`, `--filter=app test` verdes e AC da spec cobertos por testes.
