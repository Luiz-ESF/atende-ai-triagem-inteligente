import { normalize } from '../text.js';
import { queueFor } from '../taxonomy.js';

/**
 * Motor de triagem por regras: roda sem chave de API.
 * Serve de contingência quando a IA está indisponível (ou sem orçamento)
 * e como linha de base para comparar a qualidade da IA.
 */

// Palavras inteiras; "*" no fim aceita variações ("cancel*" -> cancelar, cancelamento, cancelei).
const CATEGORY_KEYWORDS = {
  RECLAMACAO_FORMAL: ['procon', 'reclame aqui', 'reclameaqui', 'consumidor gov', 'advogad*', 'processar', 'processo judicial', 'justica', 'juizado', 'ouvidoria'],
  PRIVACIDADE_LGPD: ['lgpd', 'meus dados', 'dados pessoais', 'titular dos dados', 'portabilidade', 'vazamento', 'vazaram'],
  CANCELAMENTO: ['cancel*', 'reembols*', 'estorn*', 'dinheiro de volta', 'devolver o dinheiro', 'encerrar a conta', 'encerrar minha conta'],
  FINANCEIRO: ['boleto*', 'pix', 'fatura*', 'cobranca*', 'cobrad*', 'nota fiscal', 'nf e', 'nfe', 'pagamento*', 'paguei', 'pagar', 'segunda via', 'debito', 'razao social'],
  PEDIDO_ENTREGA: ['entrega*', 'pedido*', 'rastreio', 'rastreamento', 'transportadora', 'chegou', 'atrasad*', 'troca', 'devolucao', 'produto*', 'defeito'],
  SUPORTE_TECNICO: ['erro*', 'bug', 'nao funciona', 'fora do ar', 'travando', 'travou', 'lento', 'login', 'senha', 'acesso', 'acessar', 'aplicativo', 'app', 'sistema', 'instavel', 'caiu'],
  COMERCIAL: ['planos', 'orcamento', 'contratar', 'contratacao', 'proposta comercial', 'precos', 'demonstracao', 'licencas', 'enterprise', 'funcionarios'],
};

const CRITICAL = ['procon', 'reclame aqui', 'advogad*', 'processar', 'fora do ar', 'sistema parado', 'parou tudo', 'fraude', 'golpe', 'vazamento', 'clonado', 'nao reconheco', 'caiu', 'parada', 'parado'];
const URGENT = ['urgente', 'urgencia', 'imediato', 'hoje', 'prejuizo', 'duas vezes', 'cobranca indevida', 'nao consigo', 'nao chegou', 'ate agora nada'];
const VERY_NEGATIVE = ['absurdo', 'vergonha', 'pessimo', 'ridiculo', 'palhacada', 'descaso', 'nunca mais', 'lixo', 'horrivel', 'revoltad*'];
const NEGATIVE = ['problema*', 'insatisfeit*', 'chatead*', 'demora*', 'demorando', 'ruim', 'atrasad*', 'nao funciona', 'erro*', 'cobrad*', 'defeito', 'nada'];
const POSITIVE = ['obrigad*', 'parabens', 'excelente', 'otimo', 'adorei', 'gostei', 'agradec*', 'rapidinho'];
const CHURN = ['cancel*', 'concorrente', 'nunca mais', 'trocar de empresa', 'vou sair', 'encerrar', 'desistir'];

const compile = (words) =>
  words.map((w) => {
    const body = w.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*$/, '[a-z0-9]*').replace(/ /g, '\\s+');
    return { w, re: new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`) };
  });
const PATTERNS = new Map(
  [...Object.values(CATEGORY_KEYWORDS), CRITICAL, URGENT, VERY_NEGATIVE, NEGATIVE, POSITIVE, CHURN].map((l) => [l, compile(l)]),
);

const hits = (text, words) => PATTERNS.get(words).filter(({ re }) => re.test(text)).map(({ w }) => w);

export function triageByRules(maskedText) {
  const text = normalize(maskedText).replace(/[^a-z0-9]+/g, ' ');

  // Categoria: reclamação formal e LGPD têm precedência por risco jurídico,
  // mesmo que a mensagem fale de outro assunto. Fora isso, vence quem tiver mais palavras-chave.
  let category = 'OUTROS';
  let best = 0;
  for (const [cat, words] of Object.entries(CATEGORY_KEYWORDS)) {
    const n = hits(text, words).length;
    if (n > 0 && (cat === 'RECLAMACAO_FORMAL' || cat === 'PRIVACIDADE_LGPD')) {
      category = cat;
      best = n;
      break;
    }
    if (n > best) {
      best = n;
      category = cat;
    }
  }

  const veryNeg = hits(text, VERY_NEGATIVE).length;
  const neg = hits(text, NEGATIVE).length;
  const pos = hits(text, POSITIVE).length;
  let sentiment = 'NEUTRO';
  if (veryNeg > 0 || /!{2,}/.test(maskedText)) sentiment = 'MUITO_NEGATIVO';
  else if (neg > pos) sentiment = 'NEGATIVO';
  else if (pos > 0) sentiment = 'POSITIVO';

  const churnRisk = hits(text, CHURN).length > 0 || (category === 'CANCELAMENTO' && sentiment !== 'POSITIVO');

  // Cliente ameaçando sair e insatisfeito é tratado como alta prioridade (retenção).
  let priority = 'P3';
  if (hits(text, CRITICAL).length || category === 'RECLAMACAO_FORMAL') priority = 'P1';
  else if (hits(text, URGENT).length || sentiment === 'MUITO_NEGATIVO' || (churnRisk && sentiment === 'NEGATIVO')) priority = 'P2';
  else if (category === 'COMERCIAL' || category === 'OUTROS' || sentiment === 'POSITIVO') priority = 'P4';

  const firstSentence = maskedText.split(/(?<=[.!?])\s/)[0].trim();
  const summary = firstSentence.length > 140 ? `${firstSentence.slice(0, 137)}...` : firstSentence;

  return {
    category,
    priority,
    sentiment,
    churnRisk,
    queue: queueFor(category),
    summary,
    suggestedReply: null,
    kbArticles: [],
    confidence: best === 0 ? 0.3 : Math.min(0.5 + best * 0.1, 0.8),
    engine: 'regras',
  };
}
