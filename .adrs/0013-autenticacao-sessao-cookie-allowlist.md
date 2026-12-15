# 0013 — Autenticação por sessão em cookie, cadastro por allowlist e guard global

- **Status:** aceito
- **Data:** 2026-12-15
- **Spec:** `.specs/0014-agent-security-hardening.md` (R1–R12 de autenticação)
- **Plano:** `.plans/0014-agent-security-hardening-plan.md`
- **Relacionados:** `.adrs/0012-run-pausado-aguardando-aprovacao.md` (a aprovação ganhou autoria), `.adrs/0009-roteamento-minimo-no-app-web.md` (o app ganhou a tela de entrada)

## Contexto

Até aqui qualquer pessoa que alcançasse a API podia listar, criar, rodar e aprovar agentes (o ADR 0012 registra isso como limitação). A spec 0014 exige que só contas válidas usem a plataforma e que **todo endpoint, exceto criar conta e entrar, seja privado**. É um domínio de autenticação, que o `.docs/RULES.md` manda registrar em ADR.

## Decisão

1. **Sessão opaca em cookie `HttpOnly`** (`session`, `SameSite=Lax`, `Secure` em produção). O valor é aleatório (256 bits) e o banco guarda só o **hash sha256**; vazar a tabela não entrega sessões. Logout apaga a linha. Validade `AUTH_SESSION_TTL_HOURS` (padrão 168 h).
2. **Senhas com `scrypt` do `node:crypto`**, com sal por usuário e comparação em tempo constante; nenhuma dependência nova.
3. **Guard global de negar por padrão.** `AuthGuard` é `APP_GUARD`; só `@Public()` abre uma rota e só `POST /auth/register` e `POST /auth/login` o têm. O `test/auth-matrix.e2e-spec.ts` lê os metadados do Nest e falha se uma rota nova nascer pública fora da lista fixa. As rotas do Swagger (`/docs`, `/docs-json`, `/docs-yaml`) não são rotas do Nest e passam pelo middleware `protectDocs`.
4. **CSRF por conferência de `Origin`.** Em `POST/PUT/PATCH/DELETE`, se houver `Origin`, ele precisa estar em `CORS_ORIGINS` ou ser igual ao `Host`; sem `Origin` (curl, servidor) passa, porque sem o cookie do navegador não há ataque de CSRF. CORS ganhou `credentials: true`.
5. **Cadastro por allowlist** (`AUTH_SIGNUP_ALLOWLIST`): e-mails exatos e domínios `@dominio` (sem subdomínios). Vazio = cadastro fechado. E-mail repetido responde `409` genérico.
6. **Limites contra força bruta, em memória por instância:** login 5 falhas/15 min por par e-mail+IP e 30/15 min por IP; cadastro 10/h por IP; `429` com `Retry-After`. Login erra com a mesma mensagem e o mesmo custo para e-mail inexistente e senha errada.
7. **Ports no application** (`SESSION_AUTHENTICATOR`, repositórios de usuários e sessões, `PasswordHasher`): os e2e dos outros módulos trocam só a resolução da sessão (`withTestAuth`) e o guard continua ativo.
8. **Autoria:** `agent_runs.started_by_user_id` (FK com `ON DELETE SET NULL`) e `decidedByUserId` na aprovação.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| JWT em `Authorization` guardado no `localStorage` | Sem estado no servidor | Legível por qualquer XSS; revogação difícil | O cookie `HttpOnly` é inacessível ao JavaScript e revoga ao apagar a linha |
| `@nestjs/authentication` / Passport | Pronto | Dependência nova para um fluxo pequeno | Fluxo de e-mail e senha cabe em código próprio e testável |
| `bcrypt`/`argon2` | Mais usados | Dependência nativa nova | `scrypt` está no Node, é memória-dura e basta (decisão Q6) |
| `@nestjs/throttler` | Pronto | Chave por rota, não por par e-mail+IP; depende de Redis em várias instâncias | A regra por par e por IP é específica; Redis fica para quando houver mais de uma instância (Q7) |
| Cadastro aberto com confirmação por e-mail | Sem lista a manter | Exige serviço de e-mail que não existe | Fora do escopo; a allowlist resolve para a empresa |

## Consequências

- Positivas: nenhuma rota nova fica pública por esquecimento; roubo do banco não entrega sessões; cada run e cada aprovação têm autor.
- Negativas: **sem papéis nem isolamento por dono** (todo usuário autenticado vê todos os agentes); limites em memória valem por instância; não há recuperação de senha nem exclusão de conta (Q8); o cookie exige que o app e a API compartilhem o "site" (mesmo domínio registrável) ou `CORS_ORIGINS` correto em produção.
- Impacto em código, operação e time: módulo `auth` novo; `bun run --filter=api db:migrate` (tabelas `users` e `sessions`); definir `AUTH_SIGNUP_ALLOWLIST` e reiniciar a API; app passa por `AuthGate` e pede login.
