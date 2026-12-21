import { rotuloStatus } from './regras.js';

const main = document.getElementById('conteudo');
let fecharPlanejador = null;
let cache = { drones: null, missoes: null, config: null };

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const selo = (status, texto) => `<span class="selo ${esc(status)}">${esc(texto ?? rotuloStatus[status] ?? status)}</span>`;

export async function api(caminho, opcoes = {}) {
  const r = await fetch(`/api${caminho}`, {
    ...opcoes,
    headers: { 'Content-Type': 'application/json', ...(opcoes.headers ?? {}) },
    body: opcoes.body && typeof opcoes.body !== 'string' ? JSON.stringify(opcoes.body) : opcoes.body,
  });
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(msg);
  }
  return r.json();
}

async function base() {
  if (!cache.drones) [cache.drones, cache.missoes, cache.config] = await Promise.all([api('/drones'), api('/missoes'), api('/config')]);
  return cache;
}
export function invalidar() { cache = { drones: null, missoes: null, config: null }; }

function menu(ativo) {
  const itens = [['#/', 'Visão geral'], ...(cache.drones ?? []).map(d => [`#/drone/${d.id}`, d.nome.split(' ').slice(0, 2).join(' ')]),
    ['#/missoes', 'Missões'], ['#/melhorias', 'Melhorias'], ['/docs', 'API']];
  document.getElementById('menu').innerHTML = itens.map(([h, t]) => `<a href="${h}" class="${h === ativo ? 'ativo' : ''}">${esc(t)}</a>`).join('');
}

// Entrada escalonada: cada bloco da página sobe 18 px com opacidade, 70 ms depois do anterior.
function animarEntrada() {
  main.classList.remove('entrar');
  [...main.children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
  main.querySelectorAll('.grade').forEach(g => [...g.children].forEach((c, j) => c.style.setProperty('--j', Math.min(j, 10))));
  void main.offsetWidth;   // reinicia as animações
  main.classList.add('entrar');
}

async function rota() {
  await renderizar();
  animarEntrada();
}

async function renderizar() {
  if (fecharPlanejador) { fecharPlanejador(); fecharPlanejador = null; }
  main.classList.remove('cheio');
  const [, pag, id] = (location.hash.slice(1) || '/').split('/');
  try {
    await base();
    menu(pag === 'layout' ? `#/drone/${id}` : pag === 'missao' ? '#/missoes' : pag ? `#/${pag}${pag === 'drone' ? '/' + id : ''}` : '#/');
    window.scrollTo(0, 0);
    if (!pag) return visaoGeral();
    if (pag === 'drone') return await paginaDrone(id);
    if (pag === 'missoes') return paginaMissoes();
    if (pag === 'missao') return paginaMissao(Number(id));
    if (pag === 'melhorias') return await paginaMelhorias(id ?? 'todos');
    if (pag === 'layout') {
      const dados = await api(`/drones/${id}`);
      main.classList.add('cheio');
      const { abrirPlanejador } = await import('./layout.js');
      fecharPlanejador = abrirPlanejador(main, dados, cache.missoes.fases ?? [], cache.config ?? {});
      return;
    }
    main.innerHTML = '<p class="erro">Página não encontrada.</p>';
  } catch (e) {
    main.innerHTML = `<p class="erro">Erro: ${esc(e.message)}\n\nO backend está rodando? (iniciar.bat ou uvicorn backend.app:app)</p>`;
  }
}

const nomeDrone = id => cache.drones.find(d => d.id === id)?.nome ?? id;

function visaoGeral() {
  const { drones, missoes } = cache;
  main.innerHTML = `<h1>Equipe de drones FBOT</h1><p class="sub">Flying Robot League: drones, missões e melhorias.</p>
    <h2>Drones</h2><div class="grade">${drones.map(d => `<div class="cartao">
      <h3>${esc(d.nome)}</h3>
      <div class="meta">Fases ${d.fases.join(', ')} · ${esc(d.controladora)}</div>
      <p>Regulamento: ${selo(d.resumo_regras)} · ${d.n_pendencias} medida(s) a confirmar</p>
      <div class="acoes"><a href="#/drone/${d.id}">Ficha</a><a href="#/layout/${d.id}">Planejador 3D</a></div></div>`).join('')}</div>
    <h2>Fases</h2><div class="grade">${(missoes.fases ?? []).map(f => `<div class="cartao">
      <h3>Fase ${f.id}: ${esc(f.nome)}</h3>
      <div class="meta">${esc(nomeDrone(f.drone))} · máx. ${f.pontuacao_max} pts</div>
      <p>${selo(f.status === 'não iniciado' ? 'falha' : f.status === 'pronto' ? 'ok' : 'aviso', f.status)}</p>
      <div class="acoes"><a href="#/missao/${f.id}">Detalhes</a></div></div>`).join('')}</div>
    <h2>Regras gerais</h2><ul class="lista-regras">${(missoes.regras_gerais ?? []).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
}

async function paginaDrone(id) {
  const [{ drone: d, analise: a }, sim, melhorias] = await Promise.all([api(`/drones/${id}`), api(`/drones/${id}/sim`), api('/melhorias')]);
  const fr = d.frame ?? {};
  const I = sim.inercia_kg_m2;
  const linhas = [
    ['Frame', `${esc(fr.tipo)} · entre eixos ${fr.entre_eixos_mm ?? '<span class="est">não medido</span>'} mm`],
    ['Hélice', `${d.helice_pol ?? '?'}"` + (d.protetor_helice ? ' com protetor' : '')],
    ['Firmware', esc(d.firmware)], ['Controladora', esc(d.controladora)], ['Computador de bordo', esc(d.computador)],
    ['Telemetria', esc(d.telemetria)], ['Bateria', esc(d.bateria)],
    ['Massa (sem / com bateria)', `${a.massa_sem_bateria_g} g / ${a.massa_com_bateria_g} g` + (a.faltando.length ? ` <span class="est">sem massa: ${esc(a.faltando.join(', '))}</span>` : '')],
    ['CG (x, y, z)', `${sim.cg_mm.map(v => v.toFixed(1)).join(', ')} mm`],
    ['Inércia (kg·m²)', I ? `Ixx ${I.ixx.toExponential(3)} · Iyy ${I.iyy.toExponential(3)} · Izz ${I.izz.toExponential(3)}` : '<span class="est">massa incompleta</span>'],
    ['Código', `<code>${esc(d.repositorio)}</code>`],
  ];
  const fonte = f => `<span class="fonte ${esc(f ?? 'estimado')}">${esc(f ?? 'estimado')}</span>`;
  const comps = (d.componentes ?? []).map(c => `<tr><td>${esc(c.nome)}${c.bateria ? ' <span class="est">(bateria)</span>' : ''}${c.ref ? `<br><span class="meta">${esc(c.ref)}</span>` : ''}</td>
      <td class="num">${c.massa_g ?? '?'} g</td><td>${fonte(c.fonte)}</td>
      <td class="num">${(c.dim_mm ?? []).join(' × ')} mm</td></tr>`).join('');
  const itens = (fr.massa_itens ?? []).map(i => `<tr><td>${esc(i.item)}</td><td class="num">${i.massa_g ?? '?'} g</td><td>${fonte(i.fonte)}</td><td class="meta">${esc(i.ref ?? '')}</td></tr>`).join('');
  main.innerHTML = `<h1>${esc(d.nome)}</h1>
    <p class="sub">Fases ${d.fases.map(f => `<a href="#/missao/${f}">${f}</a>`).join(', ')} · <a href="#/layout/${d.id}">Abrir planejador 3D</a></p>
    <h2>Regulamento</h2><ul class="lista-regras">${a.regras.map(x => `<li>${selo(x.status)} <b>${esc(x.nome)}</b> <span class="meta">${esc(x.detalhe)}</span></li>`).join('')}</ul>
    <h2>Especificação</h2><table>${linhas.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
    <h2>O que falta medir (${a.pendencias.length})</h2>
    ${a.pendencias.length ? `<ul class="lista-regras">${a.pendencias.map(p => `<li>${selo(p.fonte === 'falta' ? 'falha' : 'medir', p.fonte)} ${esc(p.item)}</li>`).join('')}</ul>` : '<p class="sub">Tudo medido ou de datasheet.</p>'}
    <h2>Massa do frame (${a.massa_frame_g ?? '?'} g)</h2><table><tr><th>Item</th><th>Massa</th><th>Fonte</th><th>Referência</th></tr>${itens}</table>
    <h2>Componentes</h2><table><tr><th>Componente</th><th>Massa</th><th>Fonte</th><th>Dimensões (x × y × z)</th></tr>${comps}</table>
    <h2>Para o simulador</h2><p class="meta">Bloco &lt;inertial&gt; do Gazebo, calculado do layout salvo (<a href="/api/drones/${d.id}/sim">JSON</a>).</p>
    <pre class="sdf">${esc(sim.sdf_inertial)}</pre>
    <h2>Melhorias</h2>${tabelaMelhorias(melhorias.filter(m => m.drone === d.id), false)}`;
}

function paginaMissoes() {
  main.innerHTML = `<h1>Missões</h1><p class="sub">Uma página por fase, com o pipeline de autonomia e o código.</p>
    <div class="grade">${(cache.missoes.fases ?? []).map(f => `<div class="cartao"><h3>Fase ${f.id}: ${esc(f.nome)}</h3>
      <div class="meta">${esc(f.resumo)}</div><div class="acoes"><a href="#/missao/${f.id}">Detalhes</a></div></div>`).join('')}</div>`;
}

function paginaMissao(id) {
  const f = (cache.missoes.fases ?? []).find(x => x.id === id);
  if (!f) { main.innerHTML = '<p class="erro">Fase não encontrada.</p>'; return; }
  const lim = Object.entries(f.limites ?? {}).map(([k, v]) => `<li><b>${esc(k.replace(/_/g, ' '))}</b>: ${esc(v)}</li>`).join('');
  main.innerHTML = `<h1>Fase ${f.id}: ${esc(f.nome)}</h1>
    <p class="sub">Drone: <a href="#/drone/${f.drone}">${esc(nomeDrone(f.drone))}</a> · pontuação máxima ${f.pontuacao_max} · status ${esc(f.status)}</p>
    <p>${esc(f.resumo)}</p>
    <h2>Pipeline de autonomia</h2><ol class="pipeline">${(f.pipeline ?? []).map(p => `<li>${esc(p)}</li>`).join('')}</ol>
    <h2>Código</h2><p><code>${esc(f.codigo)}</code></p>
    <h2>Limites da fase</h2><ul class="lista-regras">${lim}</ul>`;
}

function tabelaMelhorias(lista, editavel) {
  if (!lista.length) return '<p class="sub">Nenhuma melhoria.</p>';
  const ordem = { alta: 0, media: 1, baixa: 2 }, ordSt = { andamento: 0, aberto: 1, feito: 2 };
  lista = [...lista].sort((a, b) => (ordSt[a.status] - ordSt[b.status]) || (ordem[a.prioridade] - ordem[b.prioridade]));
  const opc = (vals, atual) => vals.map(v => `<option ${v === atual ? 'selected' : ''}>${v}</option>`).join('');
  return `<table><tr><th>Melhoria</th><th>Drone</th><th>Prioridade</th><th>Status</th><th>Responsável</th></tr>
    ${lista.map(m => editavel ? `<tr data-id="${m.id}"><td>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">#${m.id}</a> ` : ''}${esc(m.titulo)}</td><td>${esc(m.drone)}</td>
      <td><select data-campo="prioridade">${opc(['alta', 'media', 'baixa'], m.prioridade)}</select></td>
      <td><select data-campo="status">${opc(['aberto', 'andamento', 'feito'], m.status)}</select></td>
      <td><input data-campo="responsavel" value="${esc(m.responsavel)}" placeholder="nome" size="12"></td></tr>`
    : `<tr><td>${esc(m.titulo)}</td><td>${esc(m.drone)}</td><td>${selo(m.prioridade, m.prioridade)}</td>
      <td>${selo(m.status === 'feito' ? 'ok' : m.status === 'andamento' ? 'aviso' : 'medir', m.status)}</td><td>${esc(m.responsavel) || '-'}</td></tr>`).join('')}</table>`;
}

async function paginaMelhorias(filtro) {
  const todas = await api('/melhorias');
  const opcoes = ['todos', ...cache.drones.map(d => d.id), 'geral'];
  const lista = filtro === 'todos' ? todas : todas.filter(m => m.drone === filtro);
  const origem = cache.config?.github
    ? `Sincronizado com as Issues de <a href="https://github.com/${esc(cache.config.org)}/${esc(cache.config.repo_backlog)}/issues?q=label%3Amelhoria" target="_blank" rel="noopener">${esc(cache.config.org)}/${esc(cache.config.repo_backlog)}</a> (label <code>melhoria</code>).`
    : 'GitHub não configurado: gravando em <code>data/melhorias.yaml</code>. Configure GITHUB_TOKEN e GITHUB_ORG para usar as Issues.';
  main.innerHTML = `<h1>Melhorias</h1><p class="sub">${origem}</p>
    <div class="filtros">${opcoes.map(o => `<button class="${o === filtro ? 'ativo' : ''}" data-f="${o}">${esc(o)}</button>`).join('')}</div>
    <form class="form-linha" id="nova">
      <input name="titulo" placeholder="Nova melhoria" required minlength="3">
      <select name="drone">${opcoes.slice(1).map(o => `<option ${o === filtro ? 'selected' : ''}>${o}</option>`).join('')}</select>
      <select name="prioridade"><option>alta</option><option selected>media</option><option>baixa</option></select>
      <button class="botao principal">Adicionar</button><span id="msg"></span>
    </form>
    ${tabelaMelhorias(lista, true)}`;
  main.querySelectorAll('.filtros button').forEach(b => b.onclick = () => { location.hash = `#/melhorias/${b.dataset.f}`; });
  main.querySelector('#nova').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try { await api('/melhorias', { method: 'POST', body: f }); paginaMelhorias(filtro); }
    catch (err) { main.querySelector('#msg').textContent = err.message; }
  };
  main.querySelectorAll('tr[data-id] [data-campo]').forEach(el => el.onchange = async () => {
    const id = el.closest('tr').dataset.id;
    try {
      await api(`/melhorias/${id}`, { method: 'PATCH', body: { [el.dataset.campo]: el.value } });
      el.insertAdjacentHTML('afterend', '<span class="aviso-salvo">salvo</span>');
      setTimeout(() => el.parentElement.querySelector('.aviso-salvo')?.remove(), 1200);
      invalidar();
    } catch (err) { alert(err.message); }
  });
}

window.addEventListener('hashchange', rota);
rota();
