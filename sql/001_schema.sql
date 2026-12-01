-- =============================================================
-- AtendeAI - modelo de dados
-- SQLite 3.45+ (embutido no Node 22). Sintaxe próxima do ANSI SQL
-- para facilitar a migração para PostgreSQL (ver docs/postgres.md).
-- =============================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chamados (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  protocolo             TEXT    NOT NULL UNIQUE,
  canal                 TEXT    NOT NULL CHECK (canal IN ('WHATSAPP', 'EMAIL', 'CHAT', 'API')),

  -- LGPD: guardamos o contato mascarado (para o atendente) e um hash
  -- (para agrupar chamados do mesmo cliente sem guardar o dado em claro).
  contato_mascarado     TEXT    NOT NULL,
  contato_hash          TEXT    NOT NULL,
  texto_mascarado       TEXT    NOT NULL,
  pii_encontrada        TEXT    NOT NULL DEFAULT '{}',   -- JSON: {"CPF":1,"EMAIL":1}

  categoria             TEXT    NOT NULL CHECK (categoria IN (
                          'FINANCEIRO','SUPORTE_TECNICO','PEDIDO_ENTREGA','CANCELAMENTO',
                          'COMERCIAL','RECLAMACAO_FORMAL','PRIVACIDADE_LGPD','OUTROS')),
  prioridade            TEXT    NOT NULL CHECK (prioridade IN ('P1','P2','P3','P4')),
  sentimento            TEXT    NOT NULL CHECK (sentimento IN ('POSITIVO','NEUTRO','NEGATIVO','MUITO_NEGATIVO')),
  risco_churn           INTEGER NOT NULL DEFAULT 0 CHECK (risco_churn IN (0, 1)),
  fila                  TEXT    NOT NULL,
  resumo                TEXT    NOT NULL,
  resposta_sugerida     TEXT,
  artigos_kb            TEXT    NOT NULL DEFAULT '[]',   -- JSON: ["KB-001"]
  confianca             REAL    NOT NULL DEFAULT 0 CHECK (confianca BETWEEN 0 AND 1),
  motor                 TEXT    NOT NULL,                -- 'regras' ou 'ia:<modelo>'
  tokens_entrada        INTEGER NOT NULL DEFAULT 0,
  tokens_saida          INTEGER NOT NULL DEFAULT 0,

  status                TEXT    NOT NULL DEFAULT 'ABERTO'
                          CHECK (status IN ('ABERTO','EM_ATENDIMENTO','RESOLVIDO')),
  sla_prazo             TEXT    NOT NULL,                -- ISO 8601 (UTC)
  criado_em             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primeira_resposta_em  TEXT,
  resolvido_em          TEXT
);

-- Índices pensados nas consultas reais do painel e das filas:
-- 1) fila de trabalho: "abertos desta fila, por prioridade e prazo"
CREATE INDEX IF NOT EXISTS ix_chamados_fila_status_prio ON chamados (fila, status, prioridade, sla_prazo);
-- 2) monitor de SLA: "abertos cujo prazo vence primeiro"
CREATE INDEX IF NOT EXISTS ix_chamados_status_sla ON chamados (status, sla_prazo);
-- 3) relatórios por período
CREATE INDEX IF NOT EXISTS ix_chamados_criado_em ON chamados (criado_em);
-- 4) histórico do cliente (reincidência)
CREATE INDEX IF NOT EXISTS ix_chamados_contato_hash ON chamados (contato_hash, criado_em);

-- Trilha de auditoria (accountability - art. 6º, X da LGPD).
CREATE TABLE IF NOT EXISTS eventos_auditoria (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chamado_id  INTEGER NOT NULL REFERENCES chamados(id) ON DELETE CASCADE,
  evento      TEXT    NOT NULL,
  detalhe     TEXT,
  criado_em   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_auditoria_chamado ON eventos_auditoria (chamado_id, criado_em);

-- Trigger: toda mudança de status vira evento de auditoria e marca os carimbos de tempo.
CREATE TRIGGER IF NOT EXISTS trg_chamados_status
AFTER UPDATE OF status ON chamados
WHEN OLD.status <> NEW.status
BEGIN
  UPDATE chamados
     SET primeira_resposta_em = COALESCE(primeira_resposta_em, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
         resolvido_em = CASE WHEN NEW.status = 'RESOLVIDO'
                             THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END
   WHERE id = NEW.id;
  INSERT INTO eventos_auditoria (chamado_id, evento, detalhe)
  VALUES (NEW.id, 'STATUS_ALTERADO', OLD.status || ' -> ' || NEW.status);
END;

-- -------------------------------------------------------------
-- Views de indicadores (consumidas pelo painel)
-- -------------------------------------------------------------

-- Situação de SLA de cada chamado
CREATE VIEW IF NOT EXISTS vw_sla AS
SELECT
  c.id,
  c.protocolo,
  c.fila,
  c.prioridade,
  c.status,
  c.sla_prazo,
  CASE
    WHEN c.status <> 'ABERTO' AND c.primeira_resposta_em <= c.sla_prazo THEN 'CUMPRIDO'
    WHEN c.status <> 'ABERTO' THEN 'VIOLADO'
    WHEN strftime('%Y-%m-%dT%H:%M:%fZ','now') > c.sla_prazo THEN 'VIOLADO'
    WHEN (julianday('now') - julianday(c.criado_em))
         / NULLIF(julianday(c.sla_prazo) - julianday(c.criado_em), 0) >= 0.75 THEN 'EM_RISCO'
    ELSE 'NO_PRAZO'
  END AS situacao_sla
FROM chamados c;

-- Indicadores por fila
CREATE VIEW IF NOT EXISTS vw_indicadores_fila AS
SELECT
  c.fila,
  COUNT(*)                                                    AS total,
  SUM(c.status = 'ABERTO')                                    AS abertos,
  SUM(c.prioridade = 'P1')                                    AS criticos,
  SUM(c.risco_churn)                                          AS risco_churn,
  SUM(s.situacao_sla = 'VIOLADO')                             AS sla_violado,
  ROUND(100.0 * SUM(s.situacao_sla IN ('CUMPRIDO','NO_PRAZO','EM_RISCO')) / COUNT(*), 1) AS pct_sla_ok,
  ROUND(AVG(c.confianca), 2)                                  AS confianca_media
FROM chamados c
JOIN vw_sla s ON s.id = c.id
GROUP BY c.fila;

-- Volume diário por categoria
CREATE VIEW IF NOT EXISTS vw_volume_diario AS
SELECT
  substr(criado_em, 1, 10) AS dia,
  categoria,
  COUNT(*)                 AS total
FROM chamados
GROUP BY dia, categoria;
