# 0011 — Cliente de Redis: `ioredis`

- **Status:** aceito
- **Data:** 2026-12-14
- **Spec:** `.specs/0012-agent-cache-layers.md` (pergunta Q7)
- **Relacionados:** `.adrs/0010-cache-de-duas-camadas-dos-agentes.md`

## Contexto

O L1 do cache (ADR 0010) precisa de um cliente de Redis no `apps/api`. Nenhum estava instalado. O Nest tem `@nestjs/cache-manager`, mas ele não cobre duas camadas, época nem degradação (ADR 0010), e o requisito é falar com o Redis por um cliente dedicado. O L1 só usa `GET`, `SET … EX` e a conexão; a biblioteca fica isolada atrás de uma interface mínima (`RedisClientLike`).

## Decisão

Adotar **`ioredis` ^6** (`apps/api`), instanciado em `RedisConnection` com:

- `lazyConnect: true` e `connect()` em segundo plano com `.catch`: a API sobe sem o Redis;
- `enableOfflineQueue: false` e `maxRetriesPerRequest: 0`: com o Redis fora, o comando falha **na hora** (o circuito do cache decide), em vez de enfileirar e prender o run;
- `retryStrategy` com espera crescente (200 ms por tentativa, máximo 5 s): reconecta sozinho quando o Redis volta;
- **sempre** um listener de `error` (sem ele, o evento derrubaria o processo), que loga uma vez por queda só `errorName`, sem a mensagem nem a URL;
- `disconnect()` em `onModuleDestroy`; com `CACHE_ENABLED=false` nenhum cliente é criado.

Verificado no ambiente: o import ESM (`import { Redis } from 'ioredis'`) funciona no Node 24 e, com o servidor ausente, o comando é rejeitado imediatamente (`Stream isn't writeable and enableOfflineQueue options is false`).

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| `redis` (node-redis) | Cliente oficial | Reconexão e fila offline com comportamento diferente (a fila offline é ligada por padrão e precisa de ajuste fino para falhar rápido) | Equivalente; `ioredis` já expõe as opções de falha rápida de que o circuito depende, sem mais código |
| `@nestjs/cache-manager` + store Redis | Pacote da casa | Abstração de chave/valor sem duas camadas, época nem *single-flight*; esconde o cliente | Não cobre o requisito (ADR 0010) |
| Cliente próprio sobre `net` (RESP) | Zero dependência | Protocolo, reconexão e TLS à mão | Custo e risco maiores que a dependência |

## Consequências

- Positivas: falha rápida e reconexão automática; pequena superfície usada (`get`, `set`) e fácil de trocar pela interface `RedisClientLike`; testável com cliente falso.
- Negativas: uma dependência a mais em `apps/api` (`ioredis@6.2.0`, instalada com `bun add`, lockfile atualizado pelo Bun).
- Operação: `docker compose up -d` sobe `redis:7-alpine` sem persistência, com `maxmemory 128mb` e `volatile-lru`; `REDIS_URL` (default `redis://localhost:6379`) nunca é logada nem devolvida.
