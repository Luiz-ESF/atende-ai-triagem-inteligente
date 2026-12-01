-- =============================================================
-- Consultas de gestão do atendimento (prontas para relatórios/BI)
-- Rodar com: sqlite3 data/atende-ai.db < sql/consultas-gestao.sql
-- =============================================================

-- 1) Backlog por fila e prioridade (o que o supervisor olha de manhã)
SELECT fila, prioridade, COUNT(*) AS abertos
  FROM chamados
 WHERE status <> 'RESOLVIDO'
 GROUP BY fila, prioridade
 ORDER BY fila, prioridade;

-- 2) Próximos chamados a estourar o SLA (usa o índice ix_chamados_status_sla)
SELECT protocolo, fila, prioridade, sla_prazo,
       ROUND((julianday(sla_prazo) - julianday('now')) * 24 * 60) AS minutos_restantes
  FROM chamados
 WHERE status = 'ABERTO'
 ORDER BY sla_prazo
 LIMIT 10;

-- 3) Clientes reincidentes (3+ chamados em 30 dias) - sem expor o contato, só o hash
SELECT contato_hash, contato_mascarado, COUNT(*) AS chamados,
       MIN(criado_em) AS primeiro, MAX(criado_em) AS ultimo
  FROM chamados
 WHERE criado_em >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
 GROUP BY contato_hash
HAVING COUNT(*) >= 3
 ORDER BY chamados DESC;

-- 4) Ranking de categorias por semana com função de janela
SELECT semana, categoria, total,
       RANK() OVER (PARTITION BY semana ORDER BY total DESC) AS posicao
  FROM (
    SELECT strftime('%Y-W%W', criado_em) AS semana, categoria, COUNT(*) AS total
      FROM chamados
     GROUP BY semana, categoria
  )
 ORDER BY semana DESC, posicao;

-- 5) Tempo médio até a primeira resposta, em minutos, por fila
SELECT fila,
       COUNT(primeira_resposta_em) AS respondidos,
       ROUND(AVG((julianday(primeira_resposta_em) - julianday(criado_em)) * 24 * 60), 1) AS tmpr_minutos
  FROM chamados
 WHERE primeira_resposta_em IS NOT NULL
 GROUP BY fila
 ORDER BY tmpr_minutos DESC;

-- 6) Custo da IA: tokens por dia (para acompanhar o orçamento)
SELECT substr(criado_em, 1, 10) AS dia,
       SUM(motor LIKE 'ia:%')    AS triados_ia,
       SUM(motor = 'regras')     AS triados_regras,
       SUM(tokens_entrada)       AS tokens_entrada,
       SUM(tokens_saida)         AS tokens_saida
  FROM chamados
 GROUP BY dia
 ORDER BY dia DESC;

-- 7) Conformidade LGPD: quantos chamados chegaram com dado pessoal e de que tipo
SELECT j.key AS tipo_dado, SUM(j.value) AS ocorrencias, COUNT(DISTINCT c.id) AS chamados
  FROM chamados c, json_each(c.pii_encontrada) j
 GROUP BY j.key
 ORDER BY ocorrencias DESC;

-- 8) Prova de uso de índice (o plano deve citar ix_chamados_fila_status_prio)
EXPLAIN QUERY PLAN
SELECT * FROM chamados
 WHERE fila = 'Financeiro' AND status = 'ABERTO'
 ORDER BY prioridade, sla_prazo;
