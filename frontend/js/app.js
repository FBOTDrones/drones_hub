import { rotuloStatus } from './regras.js';

const main = document.getElementById('conteudo');
let limpar = [];          // funções que liberam o que a página abriu (WebGL, planejador)
let cache = { drones: null, missoes: null, config: null, eu: null, equipe: null, detalhes: {} };
const PRIVADAS = ['drone', 'layout', 'melhorias'];   // pedem login no site publicado

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const selo = (status, texto) => `<span class="selo ${esc(status)}">${esc(texto ?? rotuloStatus[status] ?? status)}</span>`;
const seloFase = s => selo(s === 'não iniciado' ? 'falha' : s === 'pronto' ? 'ok' : 'aviso', s);

export async function api(caminho, opcoes = {}) {
  const r = await fetch(`/api${caminho}`, {
    ...opcoes,
    headers: { 'Content-Type': 'application/json', ...(opcoes.headers ?? {}) },
    body: opcoes.body && typeof opcoes.body !== 'string' ? JSON.stringify(opcoes.body) : opcoes.body,
  });
  if (r.status === 401 && cache.config?.login) {   // sessão expirou: volta pela tela de entrar
    cache.eu = { login_ativo: true, usuario: null };
    location.hash = '#/entrar';
    throw new Error('Entre com o GitHub para continuar.');
  }
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(msg);
  }
  return r.json();
}

async function base() {
  if (!cache.drones) [cache.drones, cache.missoes, cache.config, cache.eu, cache.equipe] =
    await Promise.all([api('/drones'), api('/missoes'), api('/config'), api('/eu'), api('/equipe')]);
  return cache;
}
const detalhe = async id => (cache.detalhes[id] ??= await api(`/drones/${id}`));
export function invalidar() {
  cache = { ...cache, drones: null, missoes: null, detalhes: {} };
  import('./vitrine.js').then(v => v.esquecer());   // renders refletem o layout novo
}

const nomeCurto = d => d.nome.replace(/\s*\(.*\)/, '');
const nomeDrone = id => { const d = cache.drones.find(x => x.id === id); return d ? nomeCurto(d) : id; };

function menu(ativo) {
  const itens = [['#/', 'Início'], ...(cache.drones ?? []).map(d => [`#/drone/${d.id}`, nomeCurto(d).replace('Holybro ', '')]),
    ['#/missoes', 'Fases'], ['#/melhorias', 'Melhorias'], ['/docs', 'API']];
  document.getElementById('menu').innerHTML = itens.map(([h, t]) =>
    `<a href="${h}"${h === ativo ? ' class="ativo" aria-current="page"' : ''}>${esc(t)}</a>`).join('');
  const conta = document.getElementById('conta'), u = cache.eu?.usuario;
  if (!cache.config?.login) conta.innerHTML = '';
  else if (u) {
    conta.innerHTML = `<span class="quem">${u.avatar ? `<img src="${esc(u.avatar)}&s=64" alt="" width="28" height="28">` : ''}${esc(u.login)}</span>
      <button type="button" class="botao fino" id="sair">Sair</button>`;
    conta.querySelector('#sair').onclick = async () => { await fetch('/api/auth/sair', { method: 'POST' }); location.href = '/'; };
  } else conta.innerHTML = `<a class="botao fino" href="${urlEntrar()}">Entrar</a>`;
}
const urlEntrar = (volta = location.hash || '#/') => `/api/auth/entrar?volta=${encodeURIComponent(volta.startsWith('#/entrar') ? '#/' : volta)}`;
const precisaEntrar = pag => cache.config?.login && !cache.eu?.usuario && PRIVADAS.includes(pag);

// ---------- entrada das seções ----------
// Cada [data-a] sobe 24 px com opacidade quando entra na tela, em sequência dentro da sua seção.
// O estado escondido só existe com JS (html.js), então sem script o conteúdo aparece normal.
let observador = null;
function animarEntrada() {
  observador?.disconnect();
  main.querySelectorAll('section, header.cab, .planejador').forEach(sec =>
    sec.querySelectorAll('[data-a]').forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8))));
  observador = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('visto'); observador.unobserve(e.target); }
  }), { rootMargin: '0px 0px -8% 0px' });
  main.querySelectorAll('[data-a]').forEach(el => observador.observe(el));
}

async function rota() {
  limpar.forEach(f => f()); limpar = [];
  main.className = '';
  const [, pag, id] = (location.hash.slice(1) || '/').split('/');
  try {
    await base();
    menu(pag === 'layout' ? `#/drone/${id}` : pag === 'missao' ? '#/missoes' : pag ? `#/${pag}${pag === 'drone' ? '/' + id : ''}` : '#/');
    window.scrollTo(0, 0);
    if (precisaEntrar(pag)) paginaEntrar(location.hash);
    else if (pag === 'entrar') paginaEntrar('#/');
    else if (pag === 'sem-acesso') paginaSemAcesso();
    else if (!pag) await inicio();
    else if (pag === 'drone') await paginaDrone(id);
    else if (pag === 'missoes') paginaMissoes();
    else if (pag === 'missao') paginaMissao(Number(id));
    else if (pag === 'melhorias') await paginaMelhorias(id ?? 'todos');
    else if (pag === 'layout') {
      const dados = await api(`/drones/${id}`);
      main.className = 'cheio';
      const { abrirPlanejador } = await import('./layout.js');
      limpar.push(abrirPlanejador(main, dados, cache.missoes.fases ?? [], cache.config ?? {}));
    } else main.innerHTML = '<div class="wrap cab"><p class="erro">Página não encontrada.</p></div>';
  } catch (e) {
    main.innerHTML = `<div class="wrap cab"><p class="erro">Erro: ${esc(e.message)}\n\nO backend está rodando? (iniciar.bat ou uvicorn backend.app:app)</p></div>`;
  }
  animarEntrada();
}

// ---------- peças reutilizadas ----------
function palcoAoVivo(el, id) {
  return detalhe(id).then(dados => import('./vitrine.js').then(v => {
    if (!el.isConnected) return;
    el.innerHTML = '';
    limpar.push(v.aoVivo(el, dados));
  }));
}
function preencherFotos() {
  main.querySelectorAll('img[data-foto]').forEach(async img => {
    const v = await import('./vitrine.js');
    const dados = await detalhe(img.dataset.foto);
    const pequeno = img.classList.contains('icone');
    img.src = await v.foto(dados, pequeno ? { largura: 96, altura: 96, vista: 'cima' } : { largura: 960, altura: 640 });
    img.classList.add('pronto');
  });
}
const linhaFase = f => `<a class="linha" href="#/missao/${f.id}" data-a>
    <span class="l-titulo"><span class="l-num">Fase ${f.id}</span>${esc(f.nome)}</span>
    <span class="l-meta">${esc(nomeDrone(f.drone))}</span>
    <span class="l-meta num">${f.pontuacao_max} pts</span>
    <span class="l-fim">${seloFase(f.status)}</span></a>`;
const rodape = () => `<footer class="rodape">
    <div class="wrap rodape-linha"><span>NAUTEC · C3 · FURG, Rio Grande</span>
      <span><a href="https://github.com/FBOTDrones" target="_blank" rel="noopener">GitHub FBOTDrones</a> · <a href="/docs">API</a></span></div>
    <div class="wrap"><p class="rodape-marca" aria-hidden="true">FBOT Drones</p></div></footer>`;

function secaoEquipe() {
  const e = cache.equipe;
  if (!e?.areas?.length) return '';
  return `<section class="wrap secao equipe">
      <h2 data-a>A equipe</h2>
      ${e.historico ? `<p class="lead" data-a>${esc(e.historico)}</p>` : ''}
      <div class="areas">${e.areas.map(a => `<div class="area" data-a><b>${esc(a.nome)}</b>
        <ul>${(a.pessoas ?? []).map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>`).join('')}</div>
      ${cache.config?.login && !cache.eu?.usuario ? `<p class="sub" data-a>É da equipe? <a href="${urlEntrar('#/')}">Entre com o GitHub</a> para ver as fichas, o planejador 3D e as melhorias.</p>` : ''}
    </section>`;
}

function paginaEntrar(volta) {
  main.innerHTML = `<header class="wrap cab entrar">
      <h1 data-a>Área da equipe</h1>
      <p class="lead" data-a>A ficha dos drones, o planejador 3D e as melhorias são só para quem faz parte da organização FBOTDrones no GitHub.</p>
      <div class="acoes" data-a><a class="botao principal" href="${urlEntrar(volta)}">Entrar com GitHub</a><a class="botao" href="#/">Voltar ao início</a></div>
      <p class="sub" data-a>Ainda não está na organização? Peça o convite a quem coordena a equipe.</p>
    </header>${rodape()}`;
}

function paginaSemAcesso() {
  main.innerHTML = `<header class="wrap cab entrar">
      <h1 data-a>Sem acesso</h1>
      <p class="lead" data-a>Sua conta do GitHub não é membro da organização FBOTDrones. Peça o convite a quem coordena a equipe e entre de novo depois de aceitar.</p>
      <div class="acoes" data-a><a class="botao" href="#/">Voltar ao início</a></div>
    </header>${rodape()}`;
}

// ---------- páginas ----------
async function inicio() {
  const { drones, missoes } = cache;
  const primeiro = drones[0];
  main.innerHTML = `
    <section class="hero">
      <div class="palco" id="palco" aria-label="Render 3D do drone, girando"></div>
      <div class="wrap hero-texto">
        <h1 data-a>FBOT Drones</h1>
        <p class="hero-sub" data-a>Dois drones open-hardware para a Flying Robot League. Cada peça tem posição, massa e regra conferidas antes de ir para o frame.</p>
        <div class="acoes" data-a>
          <a class="botao principal" id="abrir" href="#/layout/${primeiro.id}">Abrir o planejador 3D</a>
          <a class="botao" href="#/missoes">Ver as fases</a>
        </div>
        <div class="troca" role="group" aria-label="Drone em destaque" data-a>
          ${drones.map((d, i) => `<button type="button" data-id="${d.id}" aria-pressed="${i === 0}">${esc(nomeCurto(d))}</button>`).join('')}
        </div>
      </div>
    </section>
    <section class="wrap secao">
      <h2 data-a>Drones</h2>
      <div class="tiles">${drones.map(d => `<a class="tile" href="#/drone/${d.id}" data-a>
          <div class="tile-img"><img data-foto="${d.id}" alt="Render do ${esc(nomeCurto(d))}"></div>
          <div class="tile-rodape">
            <img class="icone" data-foto="${d.id}" alt="">
            <div><b>${esc(nomeCurto(d))}</b><span>Fases ${d.fases.join(' e ')} · ${esc(d.controladora.replace(/\s*\(.*\)/, ''))}</span></div>
            ${selo(d.resumo_regras)}
          </div></a>`).join('')}</div>
    </section>
    <section class="wrap secao">
      <h2 data-a>Fases da competição</h2>
      <div class="linhas">${(missoes.fases ?? []).map(linhaFase).join('')}</div>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Regras para todas as fases</h2>
      <ul class="regras-texto">${(missoes.regras_gerais ?? []).map(t => `<li data-a>${esc(t)}</li>`).join('')}</ul>
    </section>${secaoEquipe()}${rodape()}`;

  const palco = main.querySelector('#palco');
  let parar = null;
  const mostrar = async id => {
    parar?.(); limpar = limpar.filter(f => f !== parar);
    palco.classList.remove('pronto');
    await palcoAoVivo(palco, id); parar = limpar.at(-1);
    main.querySelector('#abrir').href = `#/layout/${id}`;
  };
  main.querySelectorAll('.troca button').forEach(b => b.onclick = () => {
    main.querySelectorAll('.troca button').forEach(x => x.setAttribute('aria-pressed', x === b));
    mostrar(b.dataset.id);
  });
  mostrar(primeiro.id);
  preencherFotos();
}

async function paginaDrone(id) {
  const [dados, sim, melhorias] = await Promise.all([detalhe(id), api(`/drones/${id}/sim`), api('/melhorias')]);
  const { drone: d, analise: a } = dados;
  const fr = d.frame ?? {};
  const I = sim.inercia_kg_m2;
  const est = t => `<span class="est">${t}</span>`;
  const linhas = [
    ['Frame', `${esc(fr.tipo)} · entre eixos ${fr.entre_eixos_mm ?? est('não medido')} mm`],
    ['Hélice', `${d.helice_pol ?? '?'}"` + (d.protetor_helice ? ' com protetor' : '')],
    ['Firmware', esc(d.firmware)], ['Controladora', esc(d.controladora)], ['Computador de bordo', esc(d.computador)],
    ['Telemetria', esc(d.telemetria)], ['Bateria', esc(d.bateria)],
    ['CG (x, y, z)', `${sim.cg_mm.map(v => v.toFixed(1)).join(', ')} mm`],
    ['Inércia (kg·m²)', I ? `Ixx ${I.ixx.toExponential(3)} · Iyy ${I.iyy.toExponential(3)} · Izz ${I.izz.toExponential(3)}` : est('massa incompleta')],
    ['Código', `<code>${esc(d.repositorio)}</code>`],
  ];
  const fonte = f => `<span class="fonte ${esc(f ?? 'estimado')}">${esc(f ?? 'estimado')}</span>`;
  const comps = (d.componentes ?? []).map(c => `<tr><td>${esc(c.nome)}${c.bateria ? ' <span class="meta">(bateria)</span>' : ''}${c.ref ? `<br><span class="meta">${esc(c.ref)}</span>` : ''}</td>
      <td class="num">${c.massa_g ?? '?'} g</td><td>${fonte(c.fonte)}</td><td class="num">${(c.dim_mm ?? []).join(' × ')} mm</td></tr>`).join('');
  const itens = (fr.massa_itens ?? []).map(i => `<tr><td>${esc(i.item)}</td><td class="num">${i.massa_g ?? '?'} g</td><td>${fonte(i.fonte)}</td><td class="meta">${esc(i.ref ?? '')}</td></tr>`).join('');
  const numero = (v, u, r) => `<div data-a><b>${v}</b><span>${u}</span><small>${r}</small></div>`;

  main.innerHTML = `
    <section class="hero hero-drone">
      <div class="palco" id="palco" aria-label="Render 3D do ${esc(nomeCurto(d))}, girando"></div>
      <div class="wrap hero-texto">
        <h1 data-a>${esc(nomeCurto(d))}</h1>
        <p class="hero-sub" data-a>Fases ${d.fases.map(f => `<a href="#/missao/${f}">${f}</a>`).join(' e ')} da FRL · ${esc(d.firmware)} · ${esc(d.controladora)}</p>
        <div class="acoes" data-a><a class="botao principal" href="#/layout/${d.id}">Abrir no planejador 3D</a></div>
      </div>
    </section>
    <section class="wrap numeros">
      ${numero(a.massa_sem_bateria_g, 'g', 'sem bateria')}
      ${numero(a.massa_com_bateria_g, 'g', 'com bateria')}
      ${numero(fr.entre_eixos_mm ?? '?', 'mm', 'entre eixos')}
      ${numero(a.pendencias.length, '', a.pendencias.length === 1 ? 'medida a confirmar' : 'medidas a confirmar')}
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Regulamento</h2>
      <ul class="checagens">${a.regras.map(x => `<li data-a>${selo(x.status)}<div><b>${esc(x.nome)}</b><span>${esc(x.detalhe)}</span></div></li>`).join('')}</ul>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Especificação</h2>
      <dl class="ficha" data-a>${linhas.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>O que falta medir</h2>
      ${a.pendencias.length ? `<ul class="checagens">${a.pendencias.map(p => `<li data-a>${selo(p.fonte === 'falta' ? 'falha' : 'medir', p.fonte)}<div><b>${esc(p.item)}</b></div></li>`).join('')}</ul>`
        : '<p class="sub" data-a>Tudo medido ou de datasheet.</p>'}
    </section>
    <section class="wrap secao">
      <h2 data-a>Massa do frame, ${a.massa_frame_g ?? '?'} g</h2>
      <div class="rolagem" data-a><table><thead><tr><th>Item</th><th>Massa</th><th>Fonte</th><th>Referência</th></tr></thead><tbody>${itens}</tbody></table></div>
    </section>
    <section class="wrap secao">
      <h2 data-a>Componentes</h2>
      <div class="rolagem" data-a><table><thead><tr><th>Componente</th><th>Massa</th><th>Fonte</th><th>Dimensões (x × y × z)</th></tr></thead><tbody>${comps}</tbody></table></div>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Para o simulador</h2>
      <div data-a><p class="sub">Bloco &lt;inertial&gt; do Gazebo, calculado do layout salvo (<a href="/api/drones/${d.id}/sim">JSON</a>).</p>
      <pre class="sdf">${esc(sim.sdf_inertial)}</pre></div>
    </section>
    <section class="wrap secao">
      <h2 data-a>Melhorias</h2>
      <div data-a>${tabelaMelhorias(melhorias.filter(m => m.drone === d.id), false)}</div>
    </section>${rodape()}`;
  palcoAoVivo(main.querySelector('#palco'), id);
}

function paginaMissoes() {
  main.innerHTML = `<header class="wrap cab">
      <h1 data-a>Fases da competição</h1>
      <p class="sub" data-a>Uma página por fase, com o pipeline de autonomia, os limites do regulamento e onde está o código.</p></header>
    <section class="wrap secao topo0">
      <div class="linhas">${(cache.missoes.fases ?? []).map(f => linhaFase(f).replace('</a>',
        `<span class="l-resumo">${esc(f.resumo)}</span></a>`)).join('')}</div>
    </section>${rodape()}`;
}

function paginaMissao(id) {
  const f = (cache.missoes.fases ?? []).find(x => x.id === id);
  if (!f) { main.innerHTML = '<div class="wrap cab"><p class="erro">Fase não encontrada.</p></div>'; return; }
  const lim = Object.entries(f.limites ?? {}).map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(v)}</dd>`).join('');
  main.innerHTML = `<header class="wrap cab">
      <h1 data-a>Fase ${f.id}: ${esc(f.nome)}</h1>
      <p class="sub" data-a><a href="#/drone/${f.drone}">${esc(nomeDrone(f.drone))}</a> · até ${f.pontuacao_max} pts · ${seloFase(f.status)}</p>
      <p class="lead" data-a>${esc(f.resumo)}</p></header>
    <section class="wrap secao duas">
      <h2 data-a>Pipeline de autonomia</h2>
      <ol class="pipeline">${(f.pipeline ?? []).map(p => `<li data-a>${esc(p)}</li>`).join('')}</ol>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Limites da fase</h2>
      <dl class="ficha" data-a>${lim}<dt>Código</dt><dd><code>${esc(f.codigo)}</code></dd></dl>
    </section>${rodape()}`;
}

function tabelaMelhorias(lista, editavel) {
  if (!lista.length) return '<p class="sub">Nenhuma melhoria registrada.</p>';
  const ordem = { alta: 0, media: 1, baixa: 2 }, ordSt = { andamento: 0, aberto: 1, feito: 2 };
  lista = [...lista].sort((a, b) => (ordSt[a.status] - ordSt[b.status]) || (ordem[a.prioridade] - ordem[b.prioridade]));
  const opc = (vals, atual) => vals.map(v => `<option ${v === atual ? 'selected' : ''}>${v}</option>`).join('');
  return `<div class="rolagem"><table><thead><tr><th>Melhoria</th><th>Drone</th><th>Prioridade</th><th>Status</th><th>Responsável</th></tr></thead><tbody>
    ${lista.map(m => editavel ? `<tr data-id="${m.id}"><td>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">#${m.id}</a> ` : ''}${esc(m.titulo)}</td><td>${esc(m.drone)}</td>
      <td><select data-campo="prioridade" aria-label="Prioridade">${opc(['alta', 'media', 'baixa'], m.prioridade)}</select></td>
      <td><select data-campo="status" aria-label="Status">${opc(['aberto', 'andamento', 'feito'], m.status)}</select></td>
      <td><input data-campo="responsavel" aria-label="Responsável" value="${esc(m.responsavel)}" placeholder="nome" size="12"></td></tr>`
    : `<tr><td>${esc(m.titulo)}</td><td>${esc(m.drone)}</td><td>${selo(m.prioridade, m.prioridade)}</td>
      <td>${selo(m.status === 'feito' ? 'ok' : m.status === 'andamento' ? 'aviso' : 'medir', m.status)}</td><td>${esc(m.responsavel) || '-'}</td></tr>`).join('')}</tbody></table></div>`;
}

async function paginaMelhorias(filtro) {
  const todas = await api('/melhorias');
  const opcoes = ['todos', ...cache.drones.map(d => d.id), 'geral'];
  const lista = filtro === 'todos' ? todas : todas.filter(m => m.drone === filtro);
  const origem = cache.config?.github
    ? `Sincronizado com as Issues de <a href="https://github.com/${esc(cache.config.org)}/${esc(cache.config.repo_backlog)}/issues?q=label%3Amelhoria" target="_blank" rel="noopener">${esc(cache.config.org)}/${esc(cache.config.repo_backlog)}</a>.`
    : 'GitHub não configurado: as melhorias ficam em <code>data/melhorias.yaml</code>. Configure GITHUB_TOKEN e GITHUB_ORG para usar as Issues.';
  main.innerHTML = `<header class="wrap cab">
      <h1 data-a>Melhorias</h1><p class="sub" data-a>${origem}</p></header>
    <section class="wrap secao topo0">
      <div class="barra" data-a>
        <div class="filtros" role="group" aria-label="Filtrar por drone">${opcoes.map(o => `<button type="button" aria-pressed="${o === filtro}" data-f="${o}">${esc(o)}</button>`).join('')}</div>
        <form class="form-linha" id="nova">
          <input name="titulo" placeholder="Nova melhoria" aria-label="Nova melhoria" required minlength="3">
          <select name="drone" aria-label="Drone">${opcoes.slice(1).map(o => `<option ${o === filtro ? 'selected' : ''}>${o}</option>`).join('')}</select>
          <select name="prioridade" aria-label="Prioridade"><option>alta</option><option selected>media</option><option>baixa</option></select>
          <button class="botao principal">Adicionar</button><span id="msg" class="erro"></span>
        </form>
      </div>
      <div data-a>${tabelaMelhorias(lista, true)}</div>
    </section>${rodape()}`;
  main.querySelectorAll('.filtros button').forEach(b => b.onclick = () => { location.hash = `#/melhorias/${b.dataset.f}`; });
  main.querySelector('#nova').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try { await api('/melhorias', { method: 'POST', body: f }); await paginaMelhorias(filtro); animarEntrada(); }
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
