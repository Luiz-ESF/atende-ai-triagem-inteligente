/**
 * Mascaramento de dados pessoais (LGPD - Lei 13.709/2018).
 *
 * Princípio da necessidade: o texto enviado para a IA e gravado no banco
 * nunca carrega CPF, CNPJ, e-mail, telefone ou cartão em claro.
 * O que foi encontrado fica registrado apenas como "tipo + quantidade",
 * para auditoria, sem o valor original.
 */

const onlyDigits = (s) => s.replace(/\D/g, '');

/** Valida CPF pelos dígitos verificadores (evita mascarar qualquer número de 11 dígitos). */
export function isValidCPF(value) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (len) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}

/** Valida CNPJ pelos dígitos verificadores. */
export function isValidCNPJ(value) {
  const cnpj = onlyDigits(value);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const calc = (len) => {
    const weights = len === 12
      ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
      : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(cnpj[i]) * w, 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13]);
}

/** Algoritmo de Luhn, usado por bandeiras de cartão. */
export function isLuhn(value) {
  const digits = onlyDigits(value);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

// Ordem importa: documentos validados primeiro, telefone por último
// (o padrão de telefone é o mais "guloso").
const RULES = [
  {
    type: 'CNPJ',
    regex: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g,
    validate: isValidCNPJ,
    mask: () => '[CNPJ]',
  },
  {
    type: 'CPF',
    regex: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,
    validate: isValidCPF,
    mask: () => '[CPF]',
  },
  {
    type: 'CARTAO',
    regex: /\b(?:\d[ .-]?){12,18}\d\b/g,
    validate: isLuhn,
    mask: (m) => `[CARTAO ****${onlyDigits(m).slice(-4)}]`,
  },
  {
    type: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    validate: () => true,
    mask: () => '[EMAIL]',
  },
  {
    type: 'TELEFONE',
    // +55 (11) 98765-4321 | (11) 3333-4444 | 11987654321
    regex: /(?:\+?55[\s-]?)?\(?\b[1-9]{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}\b/g,
    validate: (m) => {
      const len = onlyDigits(m).length;
      return len >= 10 && len <= 13;
    },
    mask: () => '[TELEFONE]',
  },
];

/**
 * Mascara dados pessoais de um texto livre.
 * @param {string} text
 * @returns {{ text: string, findings: Record<string, number> }}
 */
export function maskPII(text = '') {
  let out = String(text);
  const findings = {};
  for (const rule of RULES) {
    out = out.replace(rule.regex, (match) => {
      if (!rule.validate(match)) return match;
      findings[rule.type] = (findings[rule.type] ?? 0) + 1;
      return rule.mask(match);
    });
  }
  return { text: out, findings };
}

/** Mascara o identificador do cliente (telefone/e-mail) mantendo só o suficiente para suporte. */
export function maskContact(contact = '') {
  const c = String(contact).trim();
  if (c.includes('@')) {
    const [user, domain] = c.split('@');
    return `${user.slice(0, 2)}***@${domain}`;
  }
  const digits = onlyDigits(c);
  if (digits.length >= 8) return `***${digits.slice(-4)}`;
  return '***';
}
