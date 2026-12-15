# 0001 — Persistência de agentes com PostgreSQL/Drizzle e modelo compatível com Mastra

- **Status:** aceito
- **Data:** 2026-12-09

## Contexto
O projeto precisava do primeiro domínio de agentes (`CRUD`) sem banco nem modelo definido. A spec `0001-agents-crud` exigia persistência em PostgreSQL, uso de Mastra.ai para gerenciamento/definição de agentes e um corte simples sem execução de runtime.

## Decisão
Usar **PostgreSQL** como fonte da verdade, acessado via **Drizzle ORM** (`drizzle-orm` + `@nestjs/drizzle` + `pg`) com migrations versionadas pelo **drizzle-kit**. O agente é modelado no código com campos compatíveis com o conceito de Agent do **Mastra** (`name`, `instructions` como system prompt, `description`, `model`), sem importar/executar runtime do Mastra no fluxo de CRUD.

O campo `model` é por agente, texto livre (1–120 caracteres), com default **`gpt-4.1-mini`** (constante `DEFAULT_AGENT_MODEL` no domínio e default da coluna no banco; migration `add-agent-model`). Decidido em 2026-12-09 com o usuário: padrão por agente com possibilidade de override, em vez de modelo fixo no sistema.

A **temperatura** (`temperature`) também é por agente: de **0.1 a 2.0 em passos de 0.1**, padrão **1.0** (constantes `MIN/MAX/DEFAULT_AGENT_TEMPERATURE` no domínio; migration `add-agent-temperature`). Fica em `numeric(2,1)`, que devolve 0.1 como 0.1 (um `real` devolveria 0.10000000149) e tem uma constraint `agents_temperature_range`. Como `numeric(2,1)` arredondaria 0.15 em silêncio, a API **rejeita com 400** o que não for múltiplo de 0.1. Decidido em 2026-12-09 com o usuário.

## Alternativas consideradas
| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| TypeORM (`@nestjs/typeorm`) | Integração Nest madura | Estilo mais pesado/decorators; decisão do usuário preferiu Drizzle | Usuário confirmou Drizzle (opção A) |
| Prisma | DX forte | Camada/geração extra; não era a escolha confirmada | Não selecionado |
| Mastra como runtime/fonte da verdade | Integração direta com execução | Aumenta escopo, acoplamento e infra; execução fora do corte | Spec confirmou opção A (somente definição/modelo) |

## Consequências
- Positivas: schema tipado, migration SQL versionada, CRUD simples com Postgres real, modelo pronto para evoluir para execução Mastra.
- Negativas: exige Postgres disponível para uso real/e2e integrado; validação de cron é local (dialeto 5 campos) e pode precisar ajuste futuro.
- Impacto em código/operação: novo módulo `apps/api/src/modules/agents` em camadas; `DATABASE_URL` obrigatório para runtime real; migrations em `apps/api/drizzle/`.
