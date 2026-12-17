# Octopus

> Antes chamado "Multi-Agentes". O repositório e os identificadores técnicos (pacote, banco, índice do Pinecone, servidor MCP) continuam `multi-agents` para não quebrar integrações e dados existentes.

Monorepo para gerenciar agentes customizados, personalizados e privados — criar, executar, atualizar e verificar agentes em um só lugar.

Gerenciado com [Turborepo](https://turborepo.dev/) e [Bun](https://bun.sh/).

## Estrutura

- `apps/api` - API (Nest.js) — porta 3002
- `apps/app` - cliente web (React + Vite) — planejado
- `packages/` - pacotes compartilhados (`typescript-config`, e outros conforme necessário)

## Comandos

```sh
bun install
bun run dev
bun run build
bun run lint
bun run check-types
bun run test
```

## Documentação

A documentação canônica do projeto fica em [`.docs/`](./.docs/AGENTS.md). O `README.md` é um resumo de entrada; em caso de divergência, o código e o `.docs/` prevalecem.
