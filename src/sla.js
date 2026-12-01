import { PRIORITIES } from './taxonomy.js';

/**
 * Calcula o prazo de SLA (primeira resposta) a partir da prioridade.
 * @param {string} priority P1..P4
 * @param {Date} [from]
 * @returns {Date}
 */
export function slaDeadline(priority, from = new Date()) {
  const minutes = (PRIORITIES[priority] ?? PRIORITIES.P3).slaMinutes;
  return new Date(from.getTime() + minutes * 60_000);
}

/**
 * Situação do SLA de um chamado em aberto.
 * @returns {'NO_PRAZO' | 'EM_RISCO' | 'VIOLADO'}
 */
export function slaStatus(createdAt, deadline, now = new Date()) {
  const start = new Date(createdAt).getTime();
  const end = new Date(deadline).getTime();
  const t = now.getTime();
  if (t > end) return 'VIOLADO';
  const consumed = (t - start) / (end - start);
  return consumed >= 0.75 ? 'EM_RISCO' : 'NO_PRAZO';
}
