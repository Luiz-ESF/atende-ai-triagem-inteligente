import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize as normalizePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { processMessage } from './triage/index.js';
import { fromGeneric, fromWhatsAppWebhook, ValidationError } from './channels.js';
import { aiEnabled, MODEL } from './triage/ai.js';
import { allArticles } from './kb.js';

/**
 * API REST + painel web, só com módulos nativos do Node (sem framework).
 */

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const STATUSES = new Set(['ABERTO', 'EM_ATENDIMENTO', 'RESOLVIDO']);
const MAX_BODY = 1_000_000;

const json = (res, status, data) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

async function readJSON(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ValidationError('Corpo da requisição muito grande');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new ValidationError('JSON inválido');
  }
}

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = normalizePath(join(PUBLIC_DIR, rel));
  if (!file.startsWith(normalizePath(PUBLIC_DIR))) return json(res, 403, { erro: 'Acesso negado' });
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    json(res, 404, { erro: 'Não encontrado' });
  }
}

/**
 * @param {import('./db.js').TicketRepository} repo
 * @param {{ triageOptions?: object }} [options]
 */
export function createApp(repo, options = {}) {
  const triage = (msg) => processMessage(repo, msg, options.triageOptions);

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const method = req.method;

    try {
      if (method === 'GET' && pathname === '/api/saude') {
        return json(res, 200, { status: 'ok', motor: aiEnabled() ? 'ia' : 'regras', modelo: aiEnabled() ? MODEL : null });
      }

      if (method === 'POST' && pathname === '/api/chamados') {
        const ticket = await triage(fromGeneric(await readJSON(req)));
        return json(res, 201, ticket);
      }

      // Verificação do webhook exigida pela Meta ao cadastrar a URL.
      if (method === 'GET' && pathname === '/webhooks/whatsapp') {
        const ok = url.searchParams.get('hub.mode') === 'subscribe' &&
          url.searchParams.get('hub.verify_token') === (process.env.WHATSAPP_VERIFY_TOKEN ?? 'atende-ai');
        res.writeHead(ok ? 200 : 403, { 'content-type': 'text/plain' });
        return res.end(ok ? url.searchParams.get('hub.challenge') ?? '' : 'forbidden');
      }

      if (method === 'POST' && pathname === '/webhooks/whatsapp') {
        const messages = fromWhatsAppWebhook(await readJSON(req));
        const created = [];
        for (const m of messages) created.push(await triage(m));
        return json(res, 200, { recebidas: messages.length, chamados: created.map((t) => t.protocolo) });
      }

      if (method === 'GET' && pathname === '/api/chamados') {
        const q = Object.fromEntries(url.searchParams);
        return json(res, 200, repo.list(q));
      }

      const match = pathname.match(/^\/api\/chamados\/(\d+)$/);
      if (match) {
        const id = Number(match[1]);
        if (method === 'GET') {
          const t = repo.get(id);
          return t ? json(res, 200, { ...t, auditoria: repo.audit(id) }) : json(res, 404, { erro: 'Chamado não encontrado' });
        }
        if (method === 'PATCH') {
          const { status } = await readJSON(req);
          if (!STATUSES.has(status)) throw new ValidationError(`Status inválido: use ${[...STATUSES].join(', ')}`);
          const t = repo.updateStatus(id, status);
          return t ? json(res, 200, t) : json(res, 404, { erro: 'Chamado não encontrado' });
        }
      }

      if (method === 'GET' && pathname === '/api/indicadores') return json(res, 200, repo.metrics());
      if (method === 'GET' && pathname === '/api/base-conhecimento') return json(res, 200, allArticles());

      if (method === 'GET' && !pathname.startsWith('/api/')) return serveStatic(res, pathname);

      return json(res, 404, { erro: 'Rota não encontrada' });
    } catch (err) {
      if (err instanceof ValidationError) return json(res, 400, { erro: err.message });
      console.error('[erro]', err);
      return json(res, 500, { erro: 'Erro interno' });
    }
  });
}

// Executado diretamente: `npm start`
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 3000);
  const repo = openDatabase();
  createApp(repo).listen(port, () => {
    console.log(`AtendeAI rodando em http://localhost:${port}`);
    console.log(`Motor de triagem: ${aiEnabled() ? `IA (${MODEL})` : 'regras (defina ANTHROPIC_API_KEY para ativar a IA)'}`);
  });
}
