import { test } from 'node:test';
import assert from 'node:assert/strict';
import { triageByRules } from '../src/triage/rules.js';
import { searchKB } from '../src/kb.js';
import { slaDeadline, slaStatus } from '../src/sla.js';
import { fromWhatsAppWebhook, fromGeneric, ValidationError } from '../src/channels.js';

// Tabela de casos: mensagem -> categoria e prioridade esperadas.
const CASES = [
  ['Preciso da segunda via do boleto de novembro', 'FINANCEIRO', 'P3'],
  ['O SISTEMA CAIU!!! Minha equipe está parada', 'SUPORTE_TECNICO', 'P1'],
  ['Quero cancelar o plano, o suporte de vocês demora demais', 'CANCELAMENTO', 'P2'],
  ['Vou abrir reclamação no Procon se não trocarem o produto', 'RECLAMACAO_FORMAL', 'P1'],
  ['Abri no Reclame Aqui: a troca do produto com defeito do meu pedido não sai', 'RECLAMACAO_FORMAL', 'P1'],
  ['Solicito a exclusão dos meus dados pessoais conforme a LGPD', 'PRIVACIDADE_LGPD', 'P3'],
  ['Meu pedido não chegou e o rastreio não atualiza', 'PEDIDO_ENTREGA', 'P2'],
  ['Gostaria de um orçamento do plano Enterprise para 80 funcionários', 'COMERCIAL', 'P4'],
  ['Parabéns pelo atendimento, muito obrigado!', 'OUTROS', 'P4'],
];

for (const [msg, category, priority] of CASES) {
  test(`regras: "${msg}" -> ${category}/${priority}`, () => {
    const r = triageByRules(msg);
    assert.equal(r.category, category);
    assert.equal(r.priority, priority);
    assert.equal(r.engine, 'regras');
  });
}

test('regras: palavra dentro de outra não conta ("demora" não é "demo")', () => {
  assert.notEqual(triageByRules('A entrega demora muito').category, 'COMERCIAL');
});

test('regras: detecta risco de churn e sentimento', () => {
  const r = triageByRules('Absurdo, vou para o concorrente e nunca mais compro aqui');
  assert.equal(r.churnRisk, true);
  assert.equal(r.sentiment, 'MUITO_NEGATIVO');
});

test('base de conhecimento retorna o artigo certo primeiro', () => {
  assert.equal(searchKB('como pego a segunda via do boleto?')[0].id, 'KB-001');
  assert.equal(searchKB('quero excluir meus dados pessoais lgpd')[0].id, 'KB-011');
  assert.deepEqual(searchKB('xyzabc'), []);
});

test('SLA: prazo por prioridade e situação', () => {
  const t0 = new Date('2026-01-05T12:00:00Z');
  assert.equal(slaDeadline('P1', t0).toISOString(), '2026-01-05T13:00:00.000Z');
  assert.equal(slaDeadline('P4', t0).toISOString(), '2026-01-06T12:00:00.000Z');
  const deadline = slaDeadline('P1', t0);
  assert.equal(slaStatus(t0, deadline, new Date('2026-01-05T12:10:00Z')), 'NO_PRAZO');
  assert.equal(slaStatus(t0, deadline, new Date('2026-01-05T12:50:00Z')), 'EM_RISCO');
  assert.equal(slaStatus(t0, deadline, new Date('2026-01-05T13:01:00Z')), 'VIOLADO');
});

test('WhatsApp: extrai só mensagens de texto do webhook', () => {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      messages: [
        { from: '5511999998888', type: 'text', text: { body: 'Oi, meu boleto venceu' } },
        { from: '5511999998888', type: 'image', image: { id: 'x' } },
      ],
      statuses: [{ status: 'delivered' }],
    } }] }],
  };
  assert.deepEqual(fromWhatsAppWebhook(payload), [
    { canal: 'WHATSAPP', contato: '5511999998888', texto: 'Oi, meu boleto venceu' },
  ]);
  assert.throws(() => fromWhatsAppWebhook({ foo: 1 }), ValidationError);
});

test('entrada genérica valida campos obrigatórios', () => {
  assert.throws(() => fromGeneric({ canal: 'EMAIL', contato: '', texto: 'oi tudo bem' }), /contato/);
  assert.throws(() => fromGeneric({ canal: 'FAX', contato: 'x', texto: 'oi tudo bem' }), /Canal/);
  assert.deepEqual(fromGeneric({ canal: 'email', contato: 'a@b.com', texto: ' oi tudo bem ' }), {
    canal: 'EMAIL', contato: 'a@b.com', texto: 'oi tudo bem',
  });
});
