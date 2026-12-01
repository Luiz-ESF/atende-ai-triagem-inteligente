/**
 * Taxonomia de atendimento: as categorias que mais aparecem em centrais
 * de atendimento de e-commerce, SaaS e serviços no Brasil.
 * Cada categoria tem uma fila de destino (o time que resolve).
 */

export const CATEGORIES = {
  FINANCEIRO: { label: 'Financeiro (boleto, Pix, NF-e, cobrança)', queue: 'Financeiro' },
  SUPORTE_TECNICO: { label: 'Suporte técnico (erro, acesso, instabilidade)', queue: 'Suporte N2' },
  PEDIDO_ENTREGA: { label: 'Pedido e entrega (rastreio, atraso, troca)', queue: 'Logística' },
  CANCELAMENTO: { label: 'Cancelamento, reembolso e estorno', queue: 'Retenção' },
  COMERCIAL: { label: 'Comercial (planos, orçamento, contratação)', queue: 'Comercial' },
  RECLAMACAO_FORMAL: { label: 'Reclamação formal (Procon, Reclame Aqui, jurídico)', queue: 'Ouvidoria' },
  PRIVACIDADE_LGPD: { label: 'Direitos do titular (LGPD)', queue: 'Encarregado de Dados (DPO)' },
  OUTROS: { label: 'Outros assuntos', queue: 'Suporte N1' },
};

export const PRIORITIES = {
  P1: { label: 'Crítica', slaMinutes: 60 },
  P2: { label: 'Alta', slaMinutes: 4 * 60 },
  P3: { label: 'Média', slaMinutes: 8 * 60 },
  P4: { label: 'Baixa', slaMinutes: 24 * 60 },
};

export const SENTIMENTS = ['POSITIVO', 'NEUTRO', 'NEGATIVO', 'MUITO_NEGATIVO'];

export const CATEGORY_KEYS = Object.keys(CATEGORIES);
export const PRIORITY_KEYS = Object.keys(PRIORITIES);

export function queueFor(category) {
  return (CATEGORIES[category] ?? CATEGORIES.OUTROS).queue;
}
