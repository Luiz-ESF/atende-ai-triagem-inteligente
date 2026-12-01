import { readFileSync } from 'node:fs';
import { tokenize } from './text.js';

/**
 * Base de conhecimento com busca por relevância (TF-IDF simplificado).
 * É o "R" de um RAG leve: os artigos mais próximos da mensagem do cliente
 * vão no contexto da IA, para que a resposta sugerida siga as políticas
 * da empresa em vez de inventar.
 */

const articles = JSON.parse(
  readFileSync(new URL('../data/base-conhecimento.json', import.meta.url), 'utf8'),
);

const docs = articles.map((a) => ({
  ...a,
  tokens: new Set(tokenize(`${a.titulo} ${a.titulo} ${a.conteudo}`)),
}));

// IDF: palavras raras pesam mais que palavras comuns a todos os artigos.
const idf = new Map();
for (const d of docs) for (const t of d.tokens) idf.set(t, (idf.get(t) ?? 0) + 1);
for (const [t, df] of idf) idf.set(t, Math.log(1 + docs.length / df));

/**
 * @param {string} query texto do cliente (já mascarado)
 * @param {number} [k] quantidade de artigos
 * @returns {Array<{id: string, titulo: string, categoria: string, conteudo: string, score: number}>}
 */
export function searchKB(query, k = 3) {
  const q = new Set(tokenize(query));
  return docs
    .map(({ tokens, ...a }) => {
      let score = 0;
      for (const t of q) if (tokens.has(t)) score += idf.get(t) ?? 0;
      return { ...a, score: Number(score.toFixed(3)) };
    })
    .filter((a) => a.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

export function allArticles() {
  return articles;
}
