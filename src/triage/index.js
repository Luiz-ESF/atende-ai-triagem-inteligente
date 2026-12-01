import { createHash } from 'node:crypto';
import { maskPII, maskContact } from '../lgpd.js';
import { searchKB } from '../kb.js';
import { slaDeadline } from '../sla.js';
import { CATEGORIES, PRIORITIES, PRIORITY_KEYS } from '../taxonomy.js';
import { triageByRules } from './rules.js';
import { triageByAI, aiEnabled } from './ai.js';

/**
 * Pipeline de um chamado:
 *   mensagem -> mascaramento LGPD -> busca na base -> IA (ou regras) -> SLA -> banco
 */

const SALT = process.env.ATENDE_AI_HASH_SALT ?? 'atende-ai-dev-salt';

export function hashContact(contact) {
  return createHash('sha256').update(`${SALT}:${String(contact).trim().toLowerCase()}`).digest('hex');
}

/**
 * Resposta-modelo do modo regras. Não cita o artigo da base (que é orientação
 * interna para o atendente); só confirma o recebimento e o prazo.
 */
function templateReply(category, priority) {
  const area = (CATEGORIES[category] ?? CATEGORIES.OUTROS).label.split(' (')[0].toLowerCase();
  const hours = PRIORITIES[priority].slaMinutes / 60;
  const prazo = hours < 24 ? `em até ${hours} ${hours === 1 ? 'hora' : 'horas'}` : 'em até 1 dia';
  return `Olá! Recebemos sua mensagem sobre ${area} e ela já está com o time responsável. Você terá um retorno ${prazo}. Obrigado pela paciência!`;
}

/** Cliente reincidente com problema aberto sobe uma prioridade. */
function escalate(priority) {
  const i = PRIORITY_KEYS.indexOf(priority);
  return i > 0 ? PRIORITY_KEYS[i - 1] : priority;
}

/**
 * @param {import('../db.js').TicketRepository} repo
 * @param {{ canal: string, contato: string, texto: string }} msg
 * @param {{ ai?: typeof triageByAI, useAI?: boolean, now?: Date }} [opts]
 */
export async function processMessage(repo, msg, opts = {}) {
  const now = opts.now ?? new Date();
  const { text: maskedText, findings } = maskPII(msg.texto);
  const kb = searchKB(maskedText, 3);

  let result;
  let fallbackReason = null;
  const useAI = opts.useAI ?? aiEnabled();
  if (useAI) {
    try {
      result = await (opts.ai ?? triageByAI)({ maskedText, channel: msg.canal, kbArticles: kb });
    } catch (err) {
      fallbackReason = err.message;
      console.warn(`[triagem] IA indisponível, usando regras: ${err.message}`);
    }
  }
  const contatoHash = hashContact(msg.contato);
  const previous = repo.customerHistory(contatoHash);

  if (!result) {
    result = triageByRules(maskedText);
    const relevant = kb.find((a) => a.categoria === result.category);
    result.kbArticles = relevant ? [relevant.id] : [];
  }
  if (previous >= 2 && result.sentiment !== 'POSITIVO') result.priority = escalate(result.priority);
  if (result.engine === 'regras') result.suggestedReply = templateReply(result.category, result.priority);

  return repo.create({
    ...result,
    protocolo: repo.nextProtocol(now),
    canal: msg.canal,
    contatoMascarado: maskContact(msg.contato),
    contatoHash,
    textoMascarado: maskedText,
    piiEncontrada: findings,
    slaPrazo: slaDeadline(result.priority, now).toISOString(),
    criadoEm: now.toISOString(),
    fallbackReason,
  });
}
