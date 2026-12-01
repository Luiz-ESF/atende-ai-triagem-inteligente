import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Camada de dados: SQLite nativo do Node (sem ORM, SQL explícito e parametrizado).
 */

export function openDatabase(file = process.env.ATENDE_AI_DB ?? 'data/atende-ai.db') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(readFileSync(new URL('../sql/001_schema.sql', import.meta.url), 'utf8'));
  return new TicketRepository(db);
}

const toRow = (r) =>
  r && {
    ...r,
    risco_churn: Boolean(r.risco_churn),
    pii_encontrada: JSON.parse(r.pii_encontrada),
    artigos_kb: JSON.parse(r.artigos_kb),
  };

export class TicketRepository {
  constructor(db) {
    this.db = db;
    this.stmt = {
      insert: db.prepare(`
        INSERT INTO chamados (
          protocolo, canal, contato_mascarado, contato_hash, texto_mascarado, pii_encontrada,
          categoria, prioridade, sentimento, risco_churn, fila, resumo, resposta_sugerida,
          artigos_kb, confianca, motor, tokens_entrada, tokens_saida, sla_prazo, criado_em
        ) VALUES (
          :protocolo, :canal, :contato_mascarado, :contato_hash, :texto_mascarado, :pii_encontrada,
          :categoria, :prioridade, :sentimento, :risco_churn, :fila, :resumo, :resposta_sugerida,
          :artigos_kb, :confianca, :motor, :tokens_entrada, :tokens_saida, :sla_prazo, :criado_em
        )`),
      audit: db.prepare('INSERT INTO eventos_auditoria (chamado_id, evento, detalhe) VALUES (?, ?, ?)'),
      byId: db.prepare(`
        SELECT c.*, s.situacao_sla FROM chamados c JOIN vw_sla s ON s.id = c.id WHERE c.id = ?`),
      setStatus: db.prepare('UPDATE chamados SET status = ? WHERE id = ?'),
      auditOf: db.prepare('SELECT evento, detalhe, criado_em FROM eventos_auditoria WHERE chamado_id = ? ORDER BY id'),
      countToday: db.prepare("SELECT COUNT(*) AS n FROM chamados WHERE substr(criado_em, 1, 10) = ?"),
      history: db.prepare('SELECT COUNT(*) AS n FROM chamados WHERE contato_hash = ?'),
    };
  }

  /** Protocolo no padrão AAAAMMDD-000001, sequencial por dia. */
  nextProtocol(now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    const { n } = this.stmt.countToday.get(day);
    return `${day.replaceAll('-', '')}-${String(n + 1).padStart(6, '0')}`;
  }

  customerHistory(contactHash) {
    return this.stmt.history.get(contactHash).n;
  }

  /** Insere chamado + evento de auditoria na mesma transação. */
  create(t) {
    this.db.exec('BEGIN');
    try {
      const { lastInsertRowid } = this.stmt.insert.run({
        protocolo: t.protocolo,
        canal: t.canal,
        contato_mascarado: t.contatoMascarado,
        contato_hash: t.contatoHash,
        texto_mascarado: t.textoMascarado,
        pii_encontrada: JSON.stringify(t.piiEncontrada),
        categoria: t.category,
        prioridade: t.priority,
        sentimento: t.sentiment,
        risco_churn: t.churnRisk ? 1 : 0,
        fila: t.queue,
        resumo: t.summary,
        resposta_sugerida: t.suggestedReply,
        artigos_kb: JSON.stringify(t.kbArticles),
        confianca: t.confidence,
        motor: t.engine,
        tokens_entrada: t.usage?.inputTokens ?? 0,
        tokens_saida: t.usage?.outputTokens ?? 0,
        sla_prazo: t.slaPrazo,
        criado_em: t.criadoEm,
      });
      const id = Number(lastInsertRowid);
      this.stmt.audit.run(id, 'CRIADO', `motor=${t.engine}; fila=${t.queue}; prioridade=${t.priority}`);
      const pii = Object.entries(t.piiEncontrada);
      if (pii.length) {
        this.stmt.audit.run(id, 'PII_MASCARADA', pii.map(([k, v]) => `${k}x${v}`).join(', '));
      }
      if (t.fallbackReason) this.stmt.audit.run(id, 'CONTINGENCIA_REGRAS', t.fallbackReason);
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  get(id) {
    return toRow(this.stmt.byId.get(id));
  }

  audit(id) {
    return this.stmt.auditOf.all(id);
  }

  updateStatus(id, status) {
    const { changes } = this.stmt.setStatus.run(status, id);
    return changes ? this.get(id) : null;
  }

  /** Lista com filtros opcionais. Ordem: abertos primeiro, depois prioridade e prazo. */
  list({ fila, status, prioridade, limit = 50 } = {}) {
    const where = [];
    const params = [];
    if (fila) { where.push('c.fila = ?'); params.push(fila); }
    if (status) { where.push('c.status = ?'); params.push(status); }
    if (prioridade) { where.push('c.prioridade = ?'); params.push(prioridade); }
    const sql = `
      SELECT c.*, s.situacao_sla
        FROM chamados c JOIN vw_sla s ON s.id = c.id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY (c.status = 'RESOLVIDO'), c.prioridade, c.sla_prazo
       LIMIT ?`;
    params.push(Math.min(Math.max(Number(limit) || 50, 1), 500));
    return this.db.prepare(sql).all(...params).map(toRow);
  }

  metrics() {
    const totals = this.db.prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(c.status = 'ABERTO'), 0) AS abertos,
             COALESCE(SUM(c.prioridade = 'P1' AND c.status <> 'RESOLVIDO'), 0) AS criticos_abertos,
             COALESCE(SUM(c.risco_churn AND c.status <> 'RESOLVIDO'), 0) AS risco_churn,
             COALESCE(SUM(s.situacao_sla = 'VIOLADO'), 0) AS sla_violado,
             COALESCE(SUM(s.situacao_sla = 'EM_RISCO'), 0) AS sla_em_risco,
             COALESCE(SUM(c.pii_encontrada <> '{}'), 0) AS com_pii_mascarada,
             COALESCE(SUM(c.motor LIKE 'ia:%'), 0) AS triados_por_ia
        FROM chamados c JOIN vw_sla s ON s.id = c.id`).get();
    return {
      ...totals,
      porFila: this.db.prepare('SELECT * FROM vw_indicadores_fila ORDER BY total DESC').all(),
      porCategoria: this.db.prepare('SELECT categoria, COUNT(*) AS total FROM chamados GROUP BY categoria ORDER BY total DESC').all(),
      porSentimento: this.db.prepare('SELECT sentimento, COUNT(*) AS total FROM chamados GROUP BY sentimento').all(),
    };
  }

  close() {
    this.db.close();
  }
}
