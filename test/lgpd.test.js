import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskPII, maskContact, isValidCPF, isValidCNPJ, isLuhn } from '../src/lgpd.js';

// Números de teste (válidos pelos dígitos verificadores, não pertencem a ninguém).
const CPF = '529.982.247-25';
const CNPJ = '11.222.333/0001-81';
const CARD = '4111 1111 1111 1111';

test('valida CPF pelos dígitos verificadores', () => {
  assert.equal(isValidCPF(CPF), true);
  assert.equal(isValidCPF('52998224725'), true);
  assert.equal(isValidCPF('529.982.247-26'), false);
  assert.equal(isValidCPF('111.111.111-11'), false);
});

test('valida CNPJ pelos dígitos verificadores', () => {
  assert.equal(isValidCNPJ(CNPJ), true);
  assert.equal(isValidCNPJ('11.222.333/0001-82'), false);
});

test('valida cartão pelo algoritmo de Luhn', () => {
  assert.equal(isLuhn(CARD), true);
  assert.equal(isLuhn('4111 1111 1111 1112'), false);
});

test('mascara CPF, CNPJ, cartão, e-mail e telefone na mesma mensagem', () => {
  const { text, findings } = maskPII(
    `CPF ${CPF}, empresa ${CNPJ}, cartão ${CARD}, e-mail ana@exemplo.com.br, whats (11) 98765-4321`,
  );
  assert.equal(text, 'CPF [CPF], empresa [CNPJ], cartão [CARTAO ****1111], e-mail [EMAIL], whats [TELEFONE]');
  assert.deepEqual(findings, { CPF: 1, CNPJ: 1, CARTAO: 1, EMAIL: 1, TELEFONE: 1 });
});

test('não mascara números que não são documentos válidos', () => {
  const msg = 'Pedido 123.456.789-00 com 3 itens, total R$ 150,00';
  const { text, findings } = maskPII(msg);
  assert.equal(text, msg);
  assert.deepEqual(findings, {});
});

test('telefone com DDI +55 é mascarado', () => {
  assert.equal(maskPII('me liga no +55 21 3333-4444').text, 'me liga no [TELEFONE]');
});

test('mascara o contato mantendo só o final', () => {
  assert.equal(maskContact('5511987654321'), '***4321');
  assert.equal(maskContact('maria@exemplo.com'), 'ma***@exemplo.com');
});
