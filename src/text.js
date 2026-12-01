/** Utilitários de texto em português: normalização e tokenização. */

const STOPWORDS = new Set(
  ('a o e é de da do das dos em no na nos nas um uma uns umas para pra por com sem que se ' +
    'meu minha meus minhas seu sua seus suas ao aos as os eu voce voces ele ela eles elas ' +
    'mas mais ja nao sim isso esse essa este esta foi ser ter tem estou esta estao ate como ' +
    'quando onde porque pois oi ola bom boa dia tarde noite obrigado obrigada favor').split(' '),
);

/** Minúsculas e sem acentos: "Não consigo" -> "nao consigo". */
export function normalize(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Tokens relevantes (sem stopwords, com 3+ letras). */
export function tokenize(text = '') {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}
