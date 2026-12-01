import Anthropic from '@anthropic-ai/sdk';
import { CATEGORIES, CATEGORY_KEYS, PRIORITIES, PRIORITY_KEYS, SENTIMENTS, queueFor } from '../taxonomy.js';

/**
 * Triagem com IA (Claude).
 * - Saída estruturada (JSON Schema): a resposta sempre volta no formato que o sistema espera.
 * - O texto chega já mascarado (LGPD): a IA nunca vê CPF, cartão, e-mail ou telefone.
 * - Artigos da base de conhecimento entram no contexto (RAG), para a resposta
 *   sugerida seguir a política da empresa.
 */

export const MODEL = process.env.ATENDE_AI_MODEL ?? 'claude-opus-5-5';

const SCHEMA = {
  type: 'object',
  properties: {
    categoria: { type: 'string', enum: CATEGORY_KEYS },
    prioridade: { type: 'string', enum: PRIORITY_KEYS },
    sentimento: { type: 'string', enum: SENTIMENTS },
    risco_churn: { type: 'boolean' },
    resumo: { type: 'string', description: 'Resumo do pedido do cliente em uma frase (até 140 caracteres).' },
    resposta_sugerida: { type: 'string', description: 'Rascunho de resposta ao cliente, pronto para o atendente revisar e enviar.' },
    artigos_usados: { type: 'array', items: { type: 'string' }, description: 'IDs dos artigos da base usados na resposta.' },
    confianca: { type: 'number', description: 'De 0 a 1: quão segura é a classificação.' },
  },
  required: ['categoria', 'prioridade', 'sentimento', 'risco_churn', 'resumo', 'resposta_sugerida', 'artigos_usados', 'confianca'],
  additionalProperties: false,
};

const categoriesText = Object.entries(CATEGORIES)
  .map(([k, v]) => `- ${k}: ${v.label} → fila ${v.queue}`)
  .join('\n');
const prioritiesText = Object.entries(PRIORITIES)
  .map(([k, v]) => `- ${k} (${v.label}): primeira resposta em até ${v.slaMinutes / 60}h`)
  .join('\n');

// Prompt de sistema fixo: não muda entre requisições, então aproveita cache de prompt.
const SYSTEM = `Você faz a triagem de mensagens que chegam à central de atendimento de uma empresa brasileira, por WhatsApp, e-mail e chat.

Para cada mensagem, classifique e escreva um rascunho de resposta que um atendente humano vai revisar antes de enviar.

Categorias:
${categoriesText}

Prioridades:
${prioritiesText}

Como decidir a prioridade:
- P1: operação do cliente parada, suspeita de fraude ou golpe, vazamento de dados, ou menção a Procon, Reclame Aqui, advogado ou processo.
- P2: cobrança indevida, cliente sem acesso, prazo estourado ou cliente muito irritado.
- P3: dúvida ou problema que não impede o cliente de seguir.
- P4: elogio, informação geral ou interesse comercial sem urgência.

Risco de churn é verdadeiro quando o cliente fala em cancelar, sair, trocar de fornecedor ou demonstra que está perdendo a confiança na empresa.

O texto já vem com dados pessoais mascarados, como [CPF], [EMAIL], [TELEFONE] e [CARTAO ****1234]. Não tente adivinhar esses dados e não peça ao cliente senha nem número completo de cartão.

Para a resposta sugerida:
- Use português do Brasil, tom cordial e direto, sem jargão técnico. No máximo 5 frases.
- Baseie prazos e políticas apenas nos artigos da base de conhecimento enviados junto com a mensagem. Se nenhum artigo cobrir o caso, diga que o time responsável vai analisar e retornar, sem inventar prazos.
- Se o cliente estiver irritado, reconheça o problema antes de explicar a solução.
- Não assine com nome; o sistema adiciona a assinatura do atendente.`;

let client;
function getClient() {
  client ??= new Anthropic({ maxRetries: 2, timeout: 60_000 });
  return client;
}

/** A IA fica ligada quando há credencial configurada, ou quando forçada por ATENDE_AI_MODE=ia. */
export function aiEnabled() {
  const mode = (process.env.ATENDE_AI_MODE ?? 'auto').toLowerCase();
  if (mode === 'regras') return false;
  if (mode === 'ia') return true;
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export class AITriageError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'AITriageError';
    this.cause = cause;
  }
}

/**
 * @param {{ maskedText: string, channel: string, kbArticles: Array<{id: string, titulo: string, conteudo: string}> }} input
 */
export async function triageByAI({ maskedText, channel, kbArticles }) {
  const kbText = kbArticles.length
    ? kbArticles.map((a) => `[${a.id}] ${a.titulo}\n${a.conteudo}`).join('\n\n')
    : '(nenhum artigo relevante encontrado)';

  let response;
  try {
    response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      // Se o classificador de segurança recusar, o próprio servidor tenta outro modelo.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // Triagem é tarefa de classificação: esforço baixo = mais rápido e mais barato.
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: SCHEMA },
      },
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages: [
        {
          role: 'user',
          content:
            `Canal: ${channel}\n\n` +
            `<base_de_conhecimento>\n${kbText}\n</base_de_conhecimento>\n\n` +
            `<mensagem_do_cliente>\n${maskedText}\n</mensagem_do_cliente>`,
        },
      ],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new AITriageError('Credencial da API inválida', err);
    if (err instanceof Anthropic.RateLimitError) throw new AITriageError('Limite de requisições atingido', err);
    if (err instanceof Anthropic.APIConnectionError) throw new AITriageError('Sem conexão com a API', err);
    if (err instanceof Anthropic.APIError) throw new AITriageError(`Erro da API (${err.status})`, err);
    throw new AITriageError(err.message ?? 'Falha inesperada na IA', err);
  }

  if (response.stop_reason === 'refusal') {
    throw new AITriageError(`IA recusou a mensagem (${response.stop_details?.category ?? 'sem categoria'})`);
  }
  if (response.stop_reason === 'max_tokens') {
    throw new AITriageError('Resposta da IA cortada por limite de tokens');
  }

  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock) throw new AITriageError('IA não retornou texto');

  let data;
  try {
    data = JSON.parse(textBlock.text);
  } catch (err) {
    throw new AITriageError('JSON inválido na resposta da IA', err);
  }

  const knownIds = new Set(kbArticles.map((a) => a.id));
  return {
    category: data.categoria,
    priority: data.prioridade,
    sentiment: data.sentimento,
    churnRisk: data.risco_churn,
    queue: queueFor(data.categoria),
    summary: data.resumo,
    suggestedReply: data.resposta_sugerida,
    kbArticles: data.artigos_usados.filter((id) => knownIds.has(id)),
    confidence: Math.max(0, Math.min(1, Number(data.confianca) || 0)),
    engine: `ia:${response.model}`,
    usage: {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
    },
  };
}
