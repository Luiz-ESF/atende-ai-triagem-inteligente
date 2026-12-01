/**
 * Adaptadores de canal: convertem o payload de cada origem para o formato interno
 * { canal, contato, texto }.
 */

const CHANNELS = new Set(['WHATSAPP', 'EMAIL', 'CHAT', 'API']);

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * Webhook da WhatsApp Business Cloud API (Meta).
 * Um mesmo POST pode trazer várias mensagens; ignoramos status de entrega
 * e mensagens que não são de texto.
 * @returns {Array<{canal: string, contato: string, texto: string}>}
 */
export function fromWhatsAppWebhook(payload) {
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    throw new ValidationError('Payload não é um webhook do WhatsApp Business');
  }
  const out = [];
  for (const entry of payload.entry) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        if (m.type === 'text' && m.text?.body) {
          out.push({ canal: 'WHATSAPP', contato: m.from, texto: m.text.body });
        }
      }
    }
  }
  return out;
}

/** Entrada genérica (formulário, chat, integração de e-mail). */
export function fromGeneric(body) {
  const canal = String(body?.canal ?? 'API').toUpperCase();
  const contato = String(body?.contato ?? '').trim();
  const texto = String(body?.texto ?? '').trim();
  if (!CHANNELS.has(canal)) throw new ValidationError(`Canal inválido: use ${[...CHANNELS].join(', ')}`);
  if (!contato) throw new ValidationError('Campo "contato" é obrigatório');
  if (texto.length < 3) throw new ValidationError('Campo "texto" precisa ter pelo menos 3 caracteres');
  if (texto.length > 5000) throw new ValidationError('Campo "texto" passa de 5000 caracteres');
  return { canal, contato, texto };
}
