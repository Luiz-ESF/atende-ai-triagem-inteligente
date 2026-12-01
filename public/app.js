const $ = (s) => document.querySelector(s);

const CATEGORY_LABEL = {
  FINANCEIRO: 'Financeiro',
  SUPORTE_TECNICO: 'Suporte técnico',
  PEDIDO_ENTREGA: 'Pedido e entrega',
  CANCELAMENTO: 'Cancelamento',
  COMERCIAL: 'Comercial',
  RECLAMACAO_FORMAL: 'Reclamação formal',
  PRIVACIDADE_LGPD: 'Privacidade (LGPD)',
  OUTROS: 'Outros',
};
const SENTIMENT_LABEL = { POSITIVO: '🙂 Positivo', NEUTRO: '😐 Neutro', NEGATIVO: '🙁 Negativo', MUITO_NEGATIVO: '😡 Muito negativo' };
const STATUS_LABEL = { ABERTO: 'Aberto', EM_ATENDIMENTO: 'Em atendimento', RESOLVIDO: 'Resolvido' };
const SLA_LABEL = { NO_PRAZO: 'No prazo', EM_RISCO: 'Em risco', VIOLADO: 'Violado', CUMPRIDO: 'Cumprido' };

const EXAMPLES = [
  ['Boleto', 'Bom dia! Preciso da segunda via do boleto, meu CPF é 529.982.247-25. Obrigado.'],
  ['Sistema fora', 'O SISTEMA CAIU DE NOVO!!! Minha equipe inteira está parada, preciso de solução agora.'],
  ['Cancelamento', 'Quero cancelar o plano, o concorrente cobra menos e o suporte de vocês demora demais.'],
  ['Procon', 'Se não resolverem a troca do meu produto até amanhã vou abrir reclamação no Procon.'],
  ['LGPD', 'Solicito a exclusão dos meus dados pessoais conforme a LGPD. Meu e-mail é maria@exemplo.com'],
];

// Escapa tudo que vem da API antes de pôr no HTML (o texto é do cliente).
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pill = (cls, text) => `<span class="pill ${esc(cls)}">${esc(text)}</span>`;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  const data = await res.json();
  if (!res.ok) throw new Error(data.erro ?? `Erro ${res.status}`);
  return data;
}

function tags(t) {
  return [
    pill(t.prioridade, t.prioridade),
    pill('', CATEGORY_LABEL[t.categoria] ?? t.categoria),
    pill('', `Fila: ${t.fila}`),
    pill('', SENTIMENT_LABEL[t.sentimento] ?? t.sentimento),
    t.risco_churn ? pill('churn', 'Risco de churn') : '',
    Object.keys(t.pii_encontrada ?? {}).length ? pill('pii', `LGPD: ${Object.keys(t.pii_encontrada).join(', ')} mascarado`) : '',
  ].join(' ');
}

async function loadHealth() {
  const h = await api('/api/saude');
  const el = $('#engine');
  el.textContent = h.motor === 'ia' ? `IA ativa · ${h.modelo}` : 'Modo regras (sem chave de IA)';
  el.classList.toggle('rules', h.motor !== 'ia');
}

async function loadMetrics() {
  const m = await api('/api/indicadores');
  const kpis = [
    ['Chamados', m.total],
    ['Em aberto', m.abertos],
    ['Críticos abertos', m.criticos_abertos, m.criticos_abertos > 0],
    ['SLA violado', m.sla_violado, m.sla_violado > 0],
    ['Risco de churn', m.risco_churn, m.risco_churn > 0],
    ['Com dados mascarados', m.com_pii_mascarada],
  ];
  $('#kpis').innerHTML = kpis
    .map(([l, v, alert]) => `<div class="kpi ${alert ? 'alert' : ''}"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`)
    .join('');

  const max = Math.max(1, ...m.porCategoria.map((c) => c.total));
  $('#bars').innerHTML = m.porCategoria.length
    ? m.porCategoria
        .map((c) => `<div class="bar"><span>${esc(CATEGORY_LABEL[c.categoria] ?? c.categoria)}</span><div class="track"><div class="fill" style="width:${(100 * c.total) / max}%"></div></div><span class="n">${esc(c.total)}</span></div>`)
        .join('')
    : '<p class="hint">Nenhum chamado ainda.</p>';

  $('#queues').innerHTML =
    '<thead><tr><th>Fila</th><th class="num">Abertos</th><th class="num">Críticos</th><th class="num">SLA ok</th></tr></thead><tbody>' +
    m.porFila.map((f) => `<tr><td>${esc(f.fila)}</td><td class="num">${esc(f.abertos)}</td><td class="num">${esc(f.criticos)}</td><td class="num">${esc(f.pct_sla_ok)}%</td></tr>`).join('') +
    '</tbody>';
}

async function loadTickets() {
  const params = new URLSearchParams();
  if ($('#f-status').value) params.set('status', $('#f-status').value);
  if ($('#f-prio').value) params.set('prioridade', $('#f-prio').value);
  const list = await api(`/api/chamados?${params}`);
  $('#tickets').innerHTML = list.length
    ? list
        .map(
          (t) => `<tr data-id="${esc(t.id)}">
            <td class="mono">${esc(t.protocolo)}</td>
            <td>${pill(t.prioridade, t.prioridade)}</td>
            <td class="sum">${esc(t.resumo)}${t.risco_churn ? ' ' + pill('churn', 'churn') : ''}</td>
            <td>${esc(CATEGORY_LABEL[t.categoria] ?? t.categoria)}</td>
            <td>${esc(t.fila)}</td>
            <td>${esc(SENTIMENT_LABEL[t.sentimento] ?? t.sentimento)}</td>
            <td>${pill(t.situacao_sla, SLA_LABEL[t.situacao_sla] ?? t.situacao_sla)}</td>
            <td>${esc(STATUS_LABEL[t.status] ?? t.status)}</td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="8" class="hint">Nenhum chamado encontrado. Simule uma mensagem acima.</td></tr>';
}

async function refresh() {
  await Promise.all([loadMetrics(), loadTickets()]);
}

let kbCache;
async function kbTitles(ids) {
  kbCache ??= Object.fromEntries((await api('/api/base-conhecimento')).map((a) => [a.id, a]));
  return ids.map((id) => kbCache[id]).filter(Boolean);
}

async function openTicket(id) {
  const t = await api(`/api/chamados/${id}`);
  const kb = await kbTitles(t.artigos_kb);
  $('#drawer-body').innerHTML = `
    <div class="actions" style="justify-content:space-between"><span class="mono">${esc(t.protocolo)}</span><button class="ghost" data-close>Fechar</button></div>
    <h3>${esc(t.resumo)}</h3>
    <div class="tags">${tags(t)}</div>
    <div><div class="label-sm">Mensagem (mascarada)</div><div class="masked">${esc(t.texto_mascarado)}</div></div>
    <div><div class="label-sm">Resposta sugerida</div><div class="reply">${esc(t.resposta_sugerida ?? '—')}</div></div>
    ${kb.length ? `<div><div class="label-sm">Base de conhecimento para o atendente</div>${kb.map((a) => `<div class="masked"><strong>${esc(a.id)} · ${esc(a.titulo)}</strong><br/>${esc(a.conteudo)}</div>`).join('')}</div>` : ''}
    <div class="hint">Canal ${esc(t.canal)} · contato ${esc(t.contato_mascarado)} · motor <span class="mono">${esc(t.motor)}</span> · confiança ${Math.round(t.confianca * 100)}%<br/>
      Criado ${fmtDate(t.criado_em)} · prazo SLA ${fmtDate(t.sla_prazo)} ${pill(t.situacao_sla, SLA_LABEL[t.situacao_sla])}</div>
    <div class="actions">
      ${['EM_ATENDIMENTO', 'RESOLVIDO'].filter((s) => s !== t.status).map((s) => `<button data-status="${s}">${STATUS_LABEL[s]}</button>`).join('')}
    </div>
    <div><div class="label-sm">Trilha de auditoria</div><ul class="audit">${t.auditoria
      .map((a) => `<li><strong>${esc(a.evento)}</strong> · ${esc(a.detalhe ?? '')}<br/><span class="hint">${fmtDate(a.criado_em)}</span></li>`)
      .join('')}</ul></div>`;
  const drawer = $('#drawer');
  drawer.hidden = false;
  drawer.onclick = async (e) => {
    if (e.target === drawer || e.target.closest('[data-close]')) drawer.hidden = true;
    const btn = e.target.closest('[data-status]');
    if (btn) {
      await api(`/api/chamados/${id}`, { method: 'PATCH', body: JSON.stringify({ status: btn.dataset.status }) });
      await Promise.all([openTicket(id), refresh()]);
    }
  };
}

function setupForm() {
  const form = $('#form');
  $('#examples').innerHTML = EXAMPLES.map(([l], i) => `<button type="button" class="ghost" data-ex="${i}">${esc(l)}</button>`).join('');
  $('#examples').onclick = (e) => {
    const b = e.target.closest('[data-ex]');
    if (b) form.texto.value = EXAMPLES[b.dataset.ex][1];
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#submit');
    btn.disabled = true;
    btn.textContent = 'Triando…';
    const out = $('#result');
    try {
      const t = await api('/api/chamados', {
        method: 'POST',
        body: JSON.stringify({ canal: form.canal.value, contato: form.contato.value, texto: form.texto.value }),
      });
      out.innerHTML = `
        <div class="tags">${tags(t)} <span class="mono">${esc(t.protocolo)}</span></div>
        <div><div class="label-sm">O que foi gravado (LGPD)</div><div class="masked">${esc(t.texto_mascarado)}</div></div>
        <div><div class="label-sm">Resposta sugerida para o atendente</div><div class="reply">${esc(t.resposta_sugerida)}</div></div>`;
      out.hidden = false;
      form.texto.value = '';
      await refresh();
    } catch (err) {
      out.innerHTML = `<div class="masked">⚠️ ${esc(err.message)}</div>`;
      out.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Triar mensagem';
    }
  };
}

$('#tickets').onclick = (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (tr) openTicket(tr.dataset.id);
};
$('#f-status').onchange = loadTickets;
$('#f-prio').onchange = loadTickets;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#drawer').hidden = true; });

setupForm();
loadHealth();
refresh();
setInterval(refresh, 15_000);
