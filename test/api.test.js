import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/server.js';

/**
 * Testes de integração: sobem a API com banco em memória e um "dublê" da IA,
 * para validar o fluxo completo sem custo e sem depender de rede.
 */

let server;
let base;
let repo;
let aiCalls = [];
let aiMode = 'ok';

const fakeAI = async (input) => {
  aiCalls.push(input);
  if (aiMode === 'fail') throw new Error('Sem conexão com a API');
  return {
    category: 'FINANCEIRO', priority: 'P2', sentiment: 'NEGATIVO', churnRisk: false,
    queue: 'Financeiro', summary: 'Cliente pede segunda via do boleto',
    suggestedReply: 'Olá! A segunda via está em Minha Conta > Financeiro.',
    kbArticles: ['KB-001'], confidence: 0.93, engine: 'ia:teste',
    usage: { inputTokens: 900, outputTokens: 120 },
  };
};

const call = async (path, opts = {}) => {
  const res = await fetch(base + path, { headers: { 'content-type': 'application/json' }, ...opts });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
};

before(async () => {
  repo = openDatabase(':memory:');
  server = createApp(repo, { triageOptions: { useAI: true, ai: fakeAI } });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});

after(() => {
  server.close();
  repo.close();
});

test('POST /api/chamados: IA recebe o texto JÁ mascarado e o chamado é gravado', async () => {
  aiMode = 'ok';
  aiCalls = [];
  const { status, body } = await call('/api/chamados', {
    method: 'POST',
    body: JSON.stringify({ canal: 'WHATSAPP', contato: '5511987654321', texto: 'Meu CPF é 529.982.247-25, preciso do boleto' }),
  });
  assert.equal(status, 201);
  assert.match(body.protocolo, /^\d{8}-\d{6}$/);
  assert.equal(body.categoria, 'FINANCEIRO');
  assert.equal(body.motor, 'ia:teste');
  assert.equal(body.contato_mascarado, '***4321');
  assert.deepEqual(body.pii_encontrada, { CPF: 1 });
  // Garantia LGPD: o CPF não saiu para a IA nem foi gravado.
  assert.equal(aiCalls[0].maskedText.includes('529.982.247-25'), false);
  assert.equal(body.texto_mascarado.includes('529.982.247-25'), false);
  assert.ok(aiCalls[0].kbArticles.some((a) => a.id === 'KB-001'), 'artigo do boleto foi para o contexto da IA');
});

test('se a IA falhar, cai para o motor de regras e registra na auditoria', async () => {
  aiMode = 'fail';
  const { status, body } = await call('/api/chamados', {
    method: 'POST',
    body: JSON.stringify({ canal: 'CHAT', contato: 'cliente-x', texto: 'Vou abrir reclamação no Procon!' }),
  });
  assert.equal(status, 201);
  assert.equal(body.motor, 'regras');
  assert.equal(body.prioridade, 'P1');
  const detail = await call(`/api/chamados/${body.id}`);
  assert.ok(detail.body.auditoria.some((e) => e.evento === 'CONTINGENCIA_REGRAS'));
});

test('cliente reincidente sobe uma prioridade', async () => {
  aiMode = 'ok';
  const send = () => call('/api/chamados', {
    method: 'POST',
    body: JSON.stringify({ canal: 'WHATSAPP', contato: '5521900001111', texto: 'boleto de novo com problema' }),
  });
  await send();
  await send();
  const third = await send();
  assert.equal(third.body.prioridade, 'P1'); // IA disse P2, reincidência promoveu
});

test('PATCH muda status, carimba a primeira resposta e audita', async () => {
  const { body: created } = await call('/api/chamados', {
    method: 'POST',
    body: JSON.stringify({ canal: 'EMAIL', contato: 'x@y.com', texto: 'preciso de ajuda com a fatura' }),
  });
  const { status, body } = await call(`/api/chamados/${created.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'RESOLVIDO' }) });
  assert.equal(status, 200);
  assert.equal(body.status, 'RESOLVIDO');
  assert.ok(body.primeira_resposta_em);
  assert.ok(body.resolvido_em);
  assert.equal(body.situacao_sla, 'CUMPRIDO');
  const { body: detail } = await call(`/api/chamados/${created.id}`);
  assert.ok(detail.auditoria.some((e) => e.detalhe === 'ABERTO -> RESOLVIDO'));

  const bad = await call(`/api/chamados/${created.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'XPTO' }) });
  assert.equal(bad.status, 400);
});

test('webhook do WhatsApp: verificação e recebimento', async () => {
  const ok = await call('/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=atende-ai&hub.challenge=123');
  assert.equal(ok.status, 200);
  assert.equal(ok.body, '123');
  const denied = await call('/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=123');
  assert.equal(denied.status, 403);

  const { status, body } = await call('/webhooks/whatsapp', {
    method: 'POST',
    body: JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: { messages: [{ from: '5531911112222', type: 'text', text: { body: 'segunda via do boleto por favor' } }] } }] }],
    }),
  });
  assert.equal(status, 200);
  assert.equal(body.recebidas, 1);
});

test('indicadores e listagem com filtro', async () => {
  const { body: m } = await call('/api/indicadores');
  assert.ok(m.total >= 5);
  assert.ok(m.porFila.length > 0);
  const { body: list } = await call('/api/chamados?prioridade=P1');
  assert.ok(list.length > 0);
  assert.ok(list.every((t) => t.prioridade === 'P1'));
});

test('erros de entrada respondem 400 e rota desconhecida 404', async () => {
  assert.equal((await call('/api/chamados', { method: 'POST', body: '{quebrado' })).status, 400);
  assert.equal((await call('/api/chamados', { method: 'POST', body: JSON.stringify({ contato: 'x' }) })).status, 400);
  assert.equal((await call('/api/nada')).status, 404);
  assert.equal((await call('/../package.json')).status, 404);
});
