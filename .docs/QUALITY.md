# Quality

> **Público:** quem precisa entender o nível de confiança atual do projeto.
> **Verificado contra o código em:** 2026-12-09.

## 1. Estado atual

Projeto em fase inicial, sem funcionalidades de domínio implementadas. A qualidade atual se limita ao baseline do scaffold:

- lint/format/typecheck configurados no monorepo (OXLint/OXFmt/TypeScript);
- testes do scaffold da API (Vitest) presentes;
- sem cobertura de produto, sem E2E de produto, sem métricas de qualidade consolidadas.

## 2. O que conta como evidência

- saída real de `bun run lint`, `bun run check-types`, `bun run build`, `bun run test`;
- testes automatizados que cubram o comportamento alterado;
- verificação manual registrada (passos + resultado) para UI/fluxos.

## 3. Lacunas conhecidas

- Sem testes de domínio (domínio ainda não existe).
- Sem pipeline de CI verificado neste repositório.
- Sem critérios de cobertura mínimos definidos.
- Sem observabilidade/alertas de produto.

## 4. Próximos passos (quando houver código de produto)

- Definir gates de CI (lint, types, build, test).
- Criar suíte de testes por camada (domínio/aplicação/interface).
- Definir critério de cobertura mínimo por workspace.
- Registrar evidências por feature/spec em `QA.md` ou relatório da entrega.
