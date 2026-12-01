<div align="center">

<img src="public/favicon.svg" width="64" alt="AtendeAI" />

# AtendeAI · Triagem Inteligente de Atendimento

**Mensagens de clientes chegam pelo WhatsApp, e-mail ou chat. A IA classifica, prioriza, encaminha para a fila certa e sugere a resposta, sem que nenhum CPF, cartão ou telefone saia da empresa.**

[![CI](https://github.com/Luiz-ESF/atende-ai-triagem-inteligente/actions/workflows/ci.yml/badge.svg)](https://github.com/Luiz-ESF/atende-ai-triagem-inteligente/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-views%20%7C%20triggers%20%7C%20%C3%ADndices-003B57?logo=sqlite&logoColor=white)
![Claude](https://img.shields.io/badge/IA-Claude%20API-D97757)
![LGPD](https://img.shields.io/badge/LGPD-by%20design-0f766e)
![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)

<img src="docs/painel.jpg" alt="Painel do AtendeAI" width="860" />

</div>

---

## O problema

Em boa parte das centrais de atendimento no Brasil, alguém ainda lê cada mensagem do WhatsApp para decidir **o assunto, a urgência e quem resolve**. Isso gera três dores conhecidas:

- **SLA estourado** porque o chamado crítico ficou no meio de dezenas de "segunda via de boleto";
- **Risco jurídico** quando uma menção a Procon, Reclame Aqui ou a um pedido da LGPD passa despercebida;
- **Dado pessoal espalhado** (CPF, cartão, telefone) em planilhas, sistemas e ferramentas de IA de terceiros.

## A solução

O AtendeAI automatiza a **triagem** (a parte repetitiva) e deixa a **decisão final com o atendente** (a parte humana):

| Etapa | O que acontece |
|---|---|
| 1. Entrada | Webhook do **WhatsApp Business Cloud API**, e-mail, chat ou API REST |
| 2. LGPD | CPF, CNPJ, cartão (Luhn), e-mail e telefone são **mascarados antes** de qualquer processamento. CPF e CNPJ são validados pelos dígitos verificadores, para não mascarar número de pedido |
| 3. Contexto | Busca na **base de conhecimento** (RAG leve com TF-IDF) os artigos de política da empresa |
| 4. IA | **Claude** devolve JSON validado por schema: categoria, prioridade, sentimento, risco de churn, resumo e rascunho de resposta |
| 5. Contingência | Se a IA cair, estourar limite ou estiver sem chave, um **motor de regras** assume, e isso fica na auditoria |
| 6. Regras de negócio | Prazo de **SLA** por prioridade e **escalonamento automático** de cliente reincidente |
| 7. Persistência | SQLite com **índices, views, trigger e trilha de auditoria** |
| 8. Painel | Indicadores, fila de chamados, detalhe com resposta sugerida e mudança de status |

<div align="center"><img src="docs/detalhe-chamado.jpg" alt="Detalhe de um chamado" width="760" /></div>

## Arquitetura

```mermaid
flowchart LR
    WA[WhatsApp<br/>webhook] --> API
    EM[E-mail / Chat<br/>REST] --> API
    API[API Node.js<br/>node:http] --> LGPD[Mascaramento<br/>LGPD]
    LGPD --> KB[(Base de<br/>conhecimento)]
    LGPD --> IA{Claude API<br/>JSON Schema}
    IA -- falhou --> REGRAS[Motor de<br/>regras]
    IA --> SLA[SLA +<br/>escalonamento]
    REGRAS --> SLA
    SLA --> DB[(SQLite<br/>views · trigger · auditoria)]
    DB --> PAINEL[Painel web]
```

**Decisões de projeto**

- **Uma dependência só** (`@anthropic-ai/sdk`). Servidor HTTP, banco (`node:sqlite`) e testes (`node:test`) são nativos do Node 22, então o projeto é leve, rápido de auditar e sem vulnerabilidade de dependência.
- **IA nunca vê dado pessoal.** O teste `api.test.js` verifica que o CPF não chega ao modelo nem ao banco.
- **IA sugere, humano decide.** A resposta é um rascunho para o atendente revisar.
- **Custo sob controle.** Esforço `low` (tarefa de classificação), prompt de sistema fixo para cache, e tokens gravados por chamado para acompanhar gasto.

## Como rodar

Requisitos: **Node.js 22.13+**.

```bash
git clone https://github.com/Luiz-ESF/atende-ai-triagem-inteligente.git
cd atende-ai-triagem-inteligente
npm install
npm run seed     # 12 chamados fictícios de exemplo
npm start        # http://localhost:3000
```

Sem chave de API o sistema roda no **modo regras**, ótimo para avaliar o projeto sem custo. Para ligar a IA:

```bash
cp .env.example .env   # e preencha ANTHROPIC_API_KEY
npm start
```

Com Docker:

```bash
docker build -t atende-ai .
docker run -p 3000:3000 -e ANTHROPIC_API_KEY=... atende-ai
```

## API

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/chamados` | Cria e tria um chamado `{ canal, contato, texto }` |
| `GET` | `/api/chamados?status=&prioridade=&fila=` | Lista com filtros (abertos primeiro, por prioridade e prazo) |
| `GET` | `/api/chamados/:id` | Detalhe com trilha de auditoria |
| `PATCH` | `/api/chamados/:id` | Muda status `{ status: "EM_ATENDIMENTO" \| "RESOLVIDO" }` |
| `GET` | `/api/indicadores` | KPIs, filas, categorias e sentimento |
| `GET` / `POST` | `/webhooks/whatsapp` | Verificação e recebimento do webhook da Meta |
| `GET` | `/api/saude` | Health check e motor ativo |

```bash
curl -X POST http://localhost:3000/api/chamados \
  -H "content-type: application/json" \
  -d '{"canal":"WHATSAPP","contato":"5511999990000","texto":"Fui cobrado duas vezes no Pix, preciso do estorno hoje"}'
```

## Banco de dados

Modelo em [`sql/001_schema.sql`](sql/001_schema.sql):

- **`CHECK` constraints** garantindo os domínios (categoria, prioridade, status);
- **4 índices compostos** desenhados a partir das consultas reais (fila de trabalho, monitor de SLA, relatórios, histórico do cliente), com `EXPLAIN QUERY PLAN` comprovando o uso;
- **Trigger** que carimba primeira resposta e resolução e grava auditoria a cada mudança de status;
- **Views** `vw_sla`, `vw_indicadores_fila` e `vw_volume_diario` alimentando o painel;
- Contato guardado **mascarado + hash SHA-256 com sal**, o que permite medir reincidência sem guardar o telefone.

Consultas de gestão prontas em [`sql/consultas-gestao.sql`](sql/consultas-gestao.sql): backlog, próximos SLAs a vencer, reincidentes, ranking semanal com `RANK() OVER`, tempo médio de primeira resposta, custo de IA por dia e relatório LGPD com `json_each`.

## Qualidade e testes

```bash
npm test
```

**29 testes** com `node:test`, rodando no **GitHub Actions** em Node 22 e 24:

- **Unitários:** validação de CPF/CNPJ/Luhn, mascaramento, regras de triagem (tabela de casos), SLA, base de conhecimento, adaptador do WhatsApp;
- **Integração:** API real com banco em memória e um **dublê da IA**, o que permite testar o fluxo inteiro sem custo e sem rede: garantia LGPD, contingência quando a IA falha, escalonamento de reincidente, trigger de status, webhook e validação de entrada (400/404, *path traversal*).

## Estrutura

```
src/
  server.js        API REST + arquivos do painel
  lgpd.js          mascaramento e validação de documentos
  triage/
    index.js       pipeline do chamado
    ai.js          integração com Claude (JSON Schema, fallback, tratamento de erro)
    rules.js       motor de contingência
  kb.js            base de conhecimento (TF-IDF)
  sla.js           prazos e situação de SLA
  channels.js      adaptadores WhatsApp / genérico
  db.js            repositório SQLite
sql/               schema, views, trigger, consultas de gestão
public/            painel (HTML, CSS e JS puros)
test/              testes unitários e de integração
```

## Próximos passos

- [ ] Enviar a resposta aprovada de volta pelo WhatsApp (Graph API)
- [ ] Autenticação de atendentes e perfis (supervisor, N1, N2)
- [ ] Migração para PostgreSQL com `pg` e *row-level security* por fila
- [ ] Conjunto de avaliação para medir acerto da IA vs. regras em mensagens reais anonimizadas

---

<div align="center">

Desenvolvido por **Luiz-ESF** · [GitHub](https://github.com/Luiz-ESF)

Procuro oportunidades em **Suporte / Service Desk, Desenvolvimento, Full Stack, Banco de Dados e QA**.
Se esse tipo de automação faz sentido para a sua empresa, vamos conversar.

</div>
