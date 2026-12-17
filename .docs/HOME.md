# HOME.md — Visão do produto

> **Público:** quem quer entender rapidamente o que é o produto e seu estado.
> **Verificado contra o código em:** 2026-12-09.

## 1. O que é

**Octopus** (antes "Multi-Agentes"; o repositório continua `multi-agents`) é uma plataforma privada para gerenciar agentes customizados/personalizados. O objetivo é centralizar o ciclo de vida dos agentes: **criar, executar, atualizar e verificar**.

## 2. Estado atual

- O produto **ainda não tem UI de negócio nem fluxos de agente implementados**.
- Existe a base do monorepo (Turborepo + Bun) e o esqueleto da API Nest.js (`apps/api`).
- O cliente web React + Vite (`apps/app`) está planejado.

## 3. O que esta home deve mostrar no futuro

Quando a UI existir, esta página deve registrar:
- a visão geral da interface principal (lista/detalhe de agentes);
- como criar/executar/atualizar/verificar um agente;
- capturas de tela reproduzíveis e o estado real verificado.

> Até lá, use `BUSINESS.md` e `ARCHITECTURE.md` como referência principal.
