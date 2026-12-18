-- Agente pessoal (spec 0022, R5): schema e role dedicados. O role nasce SEM `LOGIN` e sem senha (segredo não vai para
-- o repositório); `scripts/provision-personal-ai-role.ts` liga o login por ambiente. Exige PostgreSQL 15+ (em versões
-- anteriores o `PUBLIC` tem `CREATE` no schema `public`) e quem migra precisa poder `CREATE ROLE`/`CREATE SCHEMA`.
CREATE SCHEMA IF NOT EXISTS personal_ai;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'personal_ai_agent') THEN
    CREATE ROLE personal_ai_agent NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5;
  END IF;
END
$$;--> statement-breakpoint
-- Mesmo que o role já existisse, volta aos atributos mínimos.
ALTER ROLE personal_ai_agent NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5;--> statement-breakpoint
ALTER ROLE personal_ai_agent SET search_path = personal_ai;--> statement-breakpoint
ALTER ROLE personal_ai_agent SET statement_timeout = '10s';--> statement-breakpoint
ALTER ROLE personal_ai_agent SET lock_timeout = '3s';--> statement-breakpoint
ALTER ROLE personal_ai_agent SET idle_in_transaction_session_timeout = '15s';--> statement-breakpoint
REVOKE ALL ON SCHEMA public FROM personal_ai_agent;--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM personal_ai_agent;--> statement-breakpoint
GRANT USAGE, CREATE ON SCHEMA personal_ai TO personal_ai_agent;
