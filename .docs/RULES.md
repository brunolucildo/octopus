# Regras de trabalho

> **Público:** agentes de código e pessoas que vão executar tarefas no repositório.
> Estas regras são obrigatórias. Em caso de conflito, siga a ordem de precedência da seção 1.

## 1. Precedência de informação

1. **Código executável:** `package.json`, `turbo.json`, configs e o que realmente roda.
2. **`.docs/`:** contexto, intenção e convenções do projeto.
3. **`README.md` da raiz:** resumo de entrada; **não** é fonte de verdade.

Se o código divergir da documentação, o código vence. Atualize o `.docs` na mesma mudança — não deixe a divergência para depois.

## 2. Fluxo obrigatório

Toda tarefa de desenvolvimento segue esta ordem:

1. **Entender:** leia os documentos relevantes (`AGENTS.md` → `BUSINESS.md`/`ARCHITECTURE.md` → `DEVELOPMENT.md`/`QA.md`).
2. **Especificar:** use `create-spec` para transformar um pedido em `.specs/<slug>.md`; use `refine-spec` para auditar uma spec existente; use `feature-concept` quando também for necessário planejar; use `breakdown-specs` quando o pedido juntar várias capacidades.
3. **Planejar:** gere `.plans/<slug>-plan.md` quando a tarefa exigir implementação não trivial.
4. **Implementar:** em fatias pequenas e verificáveis, respeitando o escopo.
5. **Validar:** execute os gates de `QA.md` e a verificação manual aplicável.
6. **Registrar ADR:** crie `./.adrs/NNNN-titulo.md` para decisões estruturais.
7. **Commit e push:** quando solicitado (ou conforme o fluxo da skill usada), com Conventional Commits.
8. **Reportar:** entregue o relatório final da seção 6.

Tarefas triviais (typo, formatação, ajuste de texto) podem usar um plano de 3 linhas, mas **não pulam** o registro.

## 3. Antes de planejar

A spec segue `.specs/_template.md` (quando existir). Ela só está pronta quando:

- o escopo dentro/fora está fechado;
- todo requisito `Must` tem critério de aceite verificável;
- fluxos e estados (vazio, carregando, erro) estão descritos;
- permissões, dados sensíveis e integrações têm regras e caminhos de falha;
- perguntas abertas estão marcadas como bloqueantes ou não.

Se a skill de spec não estiver disponível, registre no plano:

1. Qual problema esta tarefa resolve?
2. Qual é o comportamento esperado, em passos observáveis?
3. O que está **fora** do escopo?
4. Quais dados entram e saem? Quem pode acessá-los?
5. Quais erros e estados vazios precisam existir?
6. Como saberemos que ficou pronto? Quais testes provam isso?
7. Que decisão arquitetural isso força? Há alternativa mais simples?

Se alguma resposta crítica estiver ambígua, **pare e pergunte** antes de implementar.

## 4. Template de plano

Arquivo: `.plans/<slug>-plan.md`.

```markdown
# Plano — <título>

- **Status:** rascunho | pronto para implementar
- **Slug:** <slug>
- **Spec:** `.specs/<slug>.md` (quando houver)
- **Data:** aaaa-mm-dd

## Contexto
Problema, usuário afetado e estado atual.

## Objetivo
Resultado observável esperado.

## Não-objetivos
O que não será feito nesta tarefa.

## Requisitos
| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite       |
| --- | --------- | ------------------------------------ | ------------------------ |
| R1  | ...       | Must                                 | Given... When... Then... |

## Abordagem
1. Passo
2. Passo

## Arquivos previstos
- `caminho` — motivo

## Testes
- Unitário:
- Integração:
- E2E:
- Manual:

## Riscos e rollback
- Risco:
- Como reverter:

## Critério de pronto
- [ ] ...

## Perguntas abertas
| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
```

## 5. Template de ADR

Arquivo: `./.adrs/NNNN-titulo.md` (numeração sequencial, `kebab-case`)

```markdown
# NNNN — <título>

- **Status:** proposto | aceito | substituído por NNNN
- **Data:** aaaa-mm-dd

## Contexto
Situação, forças e restrições que exigem uma decisão.

## Decisão
O que foi decidido, em uma frase clara.

## Alternativas consideradas
| Alternativa | Prós | Contras | Por que não |

## Consequências
- Positivas:
- Negativas:
- Impacto em código, operação e time:
```

Crie ADR quando a decisão muda estrutura, adiciona dependência relevante, define contrato entre partes, escolhe tecnologia, altera modelo de dados, autenticação ou estratégia de testes/observabilidade.

## 6. Relatório final

Ao final de cada tarefa de desenvolvimento, entregue:

1. **Decisões arquiteturais** (e link para ADR, se houver).
2. **QA manual** (passos para reproduzir).
3. **Arquivos modificados**.
4. **Bibliotecas instaladas** (ou "nenhuma").
5. **Racionais**.
6. **Comandos executados** com resultado real (ou o que não foi executado).

## 7. Limites de atuação

- **Escopo:** não refatore/renomeie/reformate código fora da tarefa.
- **Dependências:** não adicione biblioteca sem justificar problema, alternativa e custo.
- **Segredos:** nunca commite `.env`, chave, token ou credencial. Não leia segredos sem necessidade.
- **Dados:** não use dado real/sensível em teste, exemplo ou log.
- **Destrutivo:** não apague arquivos, branches ou dados sem confirmação explícita.
- **Git:** não faça force push, `--amend`, `rebase`/`reset` por conta própria, nem `--no-verify`. Não commite direto na branch padrão sem instrução explícita.
- **Gerados:** não edite `dist/`, `.turbo/`, `coverage/`, `node_modules/` ou lockfile manualmente.
- **Root `AGENTS.md`:** não remova nem edite o bloco `turborepo-agent-rules`; ele é gerenciado pelo Turbo.
- **Turborepo:** antes de alterar `turbo.json` ou comandos, leia `node_modules/turbo/docs/README.md` da versão instalada.
- **Honestidade:** não invente saída de comando, teste, benchmark ou cobertura.

## 8. Quando parar e perguntar

Pare antes de implementar se:
- o requisito admite duas interpretações com impactos diferentes;
- a mudança exige decisão de produto (modelo de agente, execução, retenção, autenticação);
- a tarefa pede algo destrutivo ou irreversível;
- seria necessário adicionar dependência pesada ou trocar tecnologia;
- há conflito entre documentos ou entre documento e código;
- a validação exigiria credencial/serviço externo que você não tem.

Ao parar, explique o bloqueio, apresente opções e recomende uma.
