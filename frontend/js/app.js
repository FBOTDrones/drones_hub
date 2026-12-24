import { limitesDoDrone, massaFrame, massaTotal, rotuloStatus } from './regras.js';

const main = document.getElementById('conteudo');
let limpar = [];          // funções que liberam o que a página abriu (WebGL, planejador)
let podeSair = null;      // o planejador avisa quando há mudança não salva
let rotaAtual = location.hash;
let cache = { drones: null, missoes: null, config: null, eu: null, equipe: null, detalhes: {} };
const PRIVADAS = ['drone', 'layout', 'melhorias'];   // pedem login no site publicado

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const selo = (status, texto) => `<span class="selo ${esc(status)}">${esc(texto ?? rotuloStatus[status] ?? status)}</span>`;
const estadoFase = { 'pronto': 'ok', 'em desenvolvimento': 'aviso', 'não iniciado': 'neutro' };
const seloFase = s => selo(estadoFase[s] ?? 'neutro', s[0].toUpperCase() + s.slice(1));
const ROTULO = { alta: 'Alta', media: 'Média', baixa: 'Baixa', aberto: 'Aberta', andamento: 'Em andamento', feito: 'Feita', geral: 'Geral', todos: 'Todas' };
const nf = (v, casas = 0) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas, minimumFractionDigits: casas });
export const virgula = t => String(t ?? '').replace(/(\d)\.(\d)/g, '$1,$2');
const semParenteses = t => String(t ?? '').replace(/\s*\(.*?\)/g, '');
const fonte = f => `<span class="fonte ${esc(f ?? 'estimado')}">${esc(f ?? 'estimado')}</span>`;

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
  import('./vitrine.js').then(v => v.esquecer());   // o palco remonta com o layout novo
}

const nomeCurto = d => semParenteses(d.nome).replace('Holybro ', '');
const nomeDrone = id => { const d = cache.drones.find(x => x.id === id); return d ? nomeCurto(d) : id; };

function menu(ativo) {
  const itens = [...(cache.drones ?? []).map(d => [`#/drone/${d.id}`, nomeCurto(d)]), ['#/missoes', 'Fases'], ['#/melhorias', 'Melhorias']];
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
// Cada [data-a] sobe 16 px quando entra na tela. O estado escondido só existe com JS (html.js).
let observador = null;
function animarEntrada() {
  observador?.disconnect();
  observador = new IntersectionObserver(es => es.filter(e => e.isIntersecting).forEach((e, i) => {
    e.target.style.setProperty('--i', Math.min(i, 6)); e.target.classList.add('visto'); observador.unobserve(e.target);
  }), { rootMargin: '0px 0px -6% 0px' });
  main.querySelectorAll('[data-a]').forEach(el => observador.observe(el));
}

const TITULOS = { missoes: 'Fases', melhorias: 'Melhorias', entrar: 'Entrar', 'sem-acesso': 'Sem acesso' };
async function rota() {
  if (podeSair && !podeSair()) { history.replaceState(null, '', rotaAtual || '#/'); return; }
  podeSair = null; rotaAtual = location.hash;
  limpar.forEach(f => f()); limpar = [];
  main.className = '';
  const [, pag, id] = (location.hash.slice(1) || '/').split('/');
  try {
    await base();
    menu(pag === 'layout' ? `#/drone/${id}` : pag === 'missao' ? '#/missoes' : pag ? `#/${pag}${pag === 'drone' ? '/' + id : ''}` : '#/');
    const sub = pag === 'drone' || pag === 'layout' ? nomeDrone(id) : pag === 'missao' ? `Fase ${id}` : TITULOS[pag];
    document.title = sub ? `${sub} | FBOT Drones` : 'FBOT Drones';
    window.scrollTo(0, 0);
    if (precisaEntrar(pag)) paginaEntrar(location.hash);
    else if (pag === 'entrar') paginaEntrar('#/');
    else if (pag === 'sem-acesso') paginaSemAcesso();
    else if (!pag) inicio();
    else if (pag === 'drone') await paginaDrone(id);
    else if (pag === 'missoes') paginaMissoes();
    else if (pag === 'missao') paginaMissao(Number(id));
    else if (pag === 'melhorias') await paginaMelhorias(id ?? 'todos');
    else if (pag === 'layout') {
      const dados = await api(`/drones/${id}`);
      main.className = 'cheio';
      const { abrirPlanejador } = await import('./layout.js');
      const p = abrirPlanejador(main, dados, cache.missoes.fases ?? [], cache.config ?? {});
      podeSair = p.podeSair; limpar.push(p.fechar);
    } else main.innerHTML = '<div class="wrap cab"><h1>Página não encontrada</h1><p class="sub"><a href="#/">Voltar ao início</a></p></div>';
  } catch (e) {
    main.innerHTML = `<div class="wrap cab"><h1>Não carregou</h1><p class="sub">${esc(e.message)}</p>
      <div class="acoes"><button type="button" class="botao" onclick="location.reload()">Tentar de novo</button></div></div>`;
  }
  document.body.classList.toggle('sem-rodape', main.className === 'cheio');
  animarEntrada();
}

// ---------- palco do drone ----------
// O pôster aparece na hora e fica no lugar se o navegador não tiver WebGL.
const poster = id => `/static/img/palco/${id}.webp`;
async function ligarPalco(el, id, opcoes) {
  try {
    const [v, dados] = await Promise.all([import('./vitrine.js'), detalhe(id)]);
    if (!el.isConnected) return null;
    const p = v.abrirPalco(el, opcoes);
    limpar.push(() => p.parar());
    p.deslocar(...(opcoes?.desvio?.() ?? [0, 0]));
    await p.trocar(dados);
    el.classList.add('pronto');
    return p;
  } catch (e) { console.warn('Palco 3D indisponível:', e); el.classList.add('sem3d'); return null; }
}
const listaPecas = d => `<ul class="pecas">${[{ id: 'frame', nome: 'Frame, motores e hélices', massa_g: massaFrame(d) }, ...(d.componentes ?? [])].map(c =>
  `<li><button type="button" data-peca="${esc(c.id)}"><span>${esc(semParenteses(c.nome))}</span><span>${c.massa_g == null ? 'a pesar' : `${nf(c.massa_g)} g`}</span></button></li>`).join('')}</ul>`;
function ligarPecas(raiz, pegarPalco) {
  let fixa = null;
  const mostrar = id => {
    pegarPalco()?.destacar(id);
    raiz.querySelectorAll('[data-peca]').forEach(b => b.classList.toggle('ativa', b.dataset.peca === id));
  };
  raiz.querySelectorAll('[data-peca]').forEach(b => {
    const id = b.dataset.peca;
    b.onpointerenter = e => { if (e.pointerType === 'mouse') mostrar(id); };
    b.onpointerleave = e => { if (e.pointerType === 'mouse') mostrar(fixa); };
    b.onfocus = () => { if (b.matches(':focus-visible')) mostrar(id); };
    b.onblur = () => mostrar(fixa);
    b.onclick = () => { fixa = fixa === id ? null : id; mostrar(fixa); };
  });
}
const linhaFase = (f, resumo) => `<li data-a><a class="linha" href="#/missao/${f.id}">
    <span class="l-titulo"><span class="l-num">Fase ${f.id}</span>${esc(f.nome)}</span>
    <span class="l-meta">${esc(nomeDrone(f.drone))}</span>
    <span class="l-meta num">${nf(f.pontuacao_max)} pts</span>
    ${seloFase(f.status)}${resumo ? `<span class="l-resumo">${esc(f.resumo)}</span>` : ''}</a></li>`;

function secaoEquipe() {
  const e = cache.equipe;
  if (!e?.areas?.length) return '';
  return `<section class="wrap secao duas">
      <div><h2 data-a>Equipe</h2>${e.historico ? `<p class="sub" data-a>${esc(e.historico)}</p>` : ''}</div>
      <dl class="equipe">${e.areas.map(a => `<div data-a><dt>${esc(a.nome)}</dt><dd>${(a.pessoas ?? []).map(esc).join(', ')}</dd></div>`).join('')}</dl>
    </section>`;
}

function paginaEntrar(volta) {
  main.innerHTML = `<header class="wrap cab entrar">
      <h1 data-a>Área da equipe</h1>
      <p class="sub" data-a>As fichas, o planejador 3D e as melhorias são para quem faz parte da organização FBOTDrones no GitHub.</p>
      <div class="acoes" data-a><a class="botao principal" href="${urlEntrar(volta)}">Entrar com GitHub</a><a class="botao" href="#/">Voltar ao início</a></div>
      <p class="sub" data-a>Recebeu um convite? <a href="https://github.com/orgs/FBOTDrones/invitation" target="_blank" rel="noopener">Aceite no GitHub</a> antes de entrar.</p>
    </header>`;
}

function paginaSemAcesso() {
  main.innerHTML = `<header class="wrap cab entrar">
      <h1 data-a>Sem acesso</h1>
      <p class="sub" data-a>Sua conta do GitHub ainda não faz parte da FBOTDrones. Se você recebeu um convite, aceite e entre de novo. Se não, peça a quem coordena a equipe.</p>
      <div class="acoes" data-a><a class="botao principal" href="https://github.com/orgs/FBOTDrones/invitation" target="_blank" rel="noopener">Ver convite no GitHub</a><a class="botao" href="${urlEntrar('#/')}">Entrar de novo</a></div>
    </header>`;
}

// ---------- páginas ----------
function inicio() {
  const { drones, missoes } = cache, fases = missoes.fases ?? [];
  const total = fases.reduce((s, f) => s + (f.pontuacao_max ?? 0), 0);
  let atual = drones[0], palco = null;
  const olhar = d => `<h2>Peça por peça</h2>
      <p class="p-massa">${textoMassa(d)}</p>
      ${listaPecas(d)}`;
  main.innerHTML = `
    <section class="abertura" id="abertura">
      <div class="estudio">
        <div class="palco" id="palco"><img class="poster" src="${poster(atual.id)}" alt="Drone ${esc(nomeCurto(atual))} montado, com todas as peças" fetchpriority="high"></div>
        <div class="wrap estudio-texto">
          <div class="a-titulo" id="a-titulo">
            <h1>FBOT Drones</h1>
            <p>Dois drones que voam sozinhos na Flying Robot League, montados e programados na FURG.</p>
            <div class="acoes"><button type="button" class="botao tinta" id="desmontar">Desmontar o drone</button></div>
          </div>
          <div class="a-pecas" id="a-pecas" inert>${olhar(atual)}</div>
          <div class="troca" role="group" aria-label="Drone no palco">
            ${drones.map((d, i) => `<button type="button" data-id="${d.id}" aria-pressed="${i === 0}">${esc(nomeCurto(d))}</button>`).join('')}
          </div>
        </div>
      </div>
    </section>

    <section class="wrap secao">
      <h2 data-a>Um drone para cada par de fases</h2>
      <div class="par">${drones.map(d => `<article data-a>
          <h3>${esc(nomeCurto(d))}</h3>
          <dl class="ficha">
            <dt>Fases</dt><dd>${d.fases.map(f => esc(fases.find(x => x.id === f)?.nome ?? f)).join(' e ')}</dd>
            <dt>Controladora</dt><dd>${esc(semParenteses(d.controladora))}</dd>
            <dt>Computador</dt><dd>${esc(semParenteses(d.computador))}</dd>
            <dt>Visão</dt><dd>${esc(visao(d))}</dd>
            <dt>Hélices</dt><dd>${d.helice_pol}"${d.protetor_helice ? ', com protetor' : ''}</dd>
          </dl>
          <a class="seguir" href="#/drone/${d.id}">Ficha completa</a></article>`).join('')}</div>
    </section>

    <section class="wrap secao">
      <h2 data-a>Quatro fases, até ${nf(total)} pontos</h2>
      <ul class="linhas">${fases.map(f => linhaFase(f)).join('')}</ul>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>As regras que decidem o projeto</h2>
      <ul class="regras-texto">${(missoes.regras_gerais ?? []).map(t => `<li data-a>${esc(t)}</li>`).join('')}</ul>
    </section>${secaoEquipe()}`;

  const sec = main.querySelector('#abertura'), el = main.querySelector('#palco');
  const titulo = main.querySelector('#a-titulo'), pecas = main.querySelector('#a-pecas');
  const largo = matchMedia('(min-width: 900px)');
  let grau = 0;
  const desvio = () => (largo.matches ? [0.17, 0] : [0, -0.17 - 0.09 * grau]);   // no celular o drone aberto sobe para não cobrir a lista
  // Rolar a abertura abre a vista explodida: o texto dá lugar à lista de peças.
  const aoRolar = () => {
    const curso = sec.offsetHeight - innerHeight + 64;
    const v = curso > 40 ? Math.min(1, Math.max(0, scrollY / (curso * 0.72))) : 0, aberto = v > 0.45;
    palco?.explodir(v);
    if (v !== grau) { grau = v; if (!largo.matches) aoTrocarTela(); }
    titulo.classList.toggle('fora', aberto); pecas.classList.toggle('dentro', aberto);
    titulo.inert = aberto; pecas.inert = !aberto;
    if (!aberto) palco?.destacar(null);
  };
  const aoTrocarTela = () => palco?.deslocar(...desvio());
  addEventListener('scroll', aoRolar, { passive: true }); largo.addEventListener('change', aoTrocarTela);
  limpar.push(() => { removeEventListener('scroll', aoRolar); largo.removeEventListener('change', aoTrocarTela); });
  main.querySelector('#desmontar').onclick = () => scrollTo({ top: (sec.offsetHeight - innerHeight + 64) * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  ligarPecas(pecas, () => palco);
  main.querySelectorAll('.troca button').forEach(b => b.onclick = async () => {
    atual = drones.find(d => d.id === b.dataset.id);
    main.querySelectorAll('.troca button').forEach(x => x.setAttribute('aria-pressed', x === b));
    pecas.innerHTML = olhar(atual); ligarPecas(pecas, () => palco);
    if (palco) { el.classList.add('trocando'); await palco.trocar(await detalhe(atual.id)); el.classList.remove('trocando'); }
    else el.querySelector('.poster').src = poster(atual.id);
  });
  ligarPalco(el, atual.id, { desvio }).then(p => { palco = p; sec.classList.toggle('sem3d', !p); aoRolar(); });
}
const visao = d => (d.componentes ?? []).filter(c => ['zed2i', 'livox', 'webcam', 'flow'].includes(c.id))
  .map(c => ({ zed2i: 'ZED 2i', livox: 'Livox Mid-360', webcam: 'câmera para baixo', flow: 'fluxo óptico' }[c.id])).join(', ');
function textoMassa(d) {
  const { total, faltando } = massaTotal(d, { semBateria: true });
  const lim = limitesDoDrone(d, cache.missoes.fases ?? []).massa_max_g;
  if (faltando.length) return 'Ainda falta pesar o frame e a cápsula para fechar a massa total.';
  return `${nf(total / 1000, 2)}\u00a0kg sem bateria${lim ? `, ${total <= lim ? 'dentro' : 'acima'} do limite de ${nf(lim / 1000)}\u00a0kg da competição` : ''}.`;
}

async function paginaDrone(id) {
  const [dados, sim, melhorias] = await Promise.all([detalhe(id), api(`/drones/${id}/sim`), api('/melhorias')]);
  const { drone: d, analise: a } = dados;
  const fr = d.frame ?? {}, I = sim.inercia_kg_m2;
  const linhas = [
    ['Frame', `${esc(fr.tipo)}, ${fr.entre_eixos_mm ? `${nf(fr.entre_eixos_mm)} mm entre eixos` : 'entre eixos a medir'}`],
    ['Hélices', `${d.helice_pol ?? '?'}"${d.protetor_helice ? ', com protetor' : ''}`],
    ['Controladora', esc(d.controladora)], ['Firmware', esc(d.firmware)], ['Computador', esc(d.computador)],
    ['Telemetria', esc(d.telemetria)], ['Bateria', esc(d.bateria)], ['Código', esc(d.repositorio)],
  ];
  const massa = (v, f) => `<td class="num">${v == null ? 'a pesar' : `${nf(v, v % 1 ? 1 : 0)} g`}</td><td>${fonte(f)}</td>`;
  const itens = [
    ...(d.componentes ?? []).map(c => `<tr><td>${esc(c.nome)}</td>${massa(c.massa_g, c.fonte)}<td class="num">${(c.dim_mm ?? []).map(v => nf(v)).join(' × ')}</td><td class="meta">${esc(c.ref ?? '')}</td></tr>`),
    ...(fr.massa_itens ?? []).map(i => `<tr><td>${esc(i.item)}</td>${massa(i.massa_g, i.fonte)}<td class="num"></td><td class="meta">${esc(i.ref ?? '')}</td></tr>`)].join('');
  const numero = (v, u, r) => `<div data-a><dd>${v}${u ? `<span>${u}</span>` : ''}</dd><dt>${r}</dt></div>`;
  const parcial = a.massa_frame_g == null ? ' (sem o frame)' : '';
  const abertas = melhorias.filter(m => m.drone === d.id && m.status !== 'feito');

  main.innerHTML = `
    <section class="estudio curto">
      <div class="palco" id="palco"><img class="poster" src="${poster(d.id)}" alt="Drone ${esc(nomeCurto(d))} montado"></div>
      <div class="wrap estudio-texto">
        <div class="a-titulo">
          <h1>${esc(nomeCurto(d))}</h1>
          <p>${d.fases.map(f => { const x = (cache.missoes.fases ?? []).find(y => y.id === f); return `<a href="#/missao/${f}">Fase ${f}${x ? `, ${esc(x.nome.toLowerCase())}` : ''}</a>`; }).join('<br>')}</p>
          <div class="acoes"><a class="botao principal" href="#/layout/${d.id}">Abrir no planejador</a></div>
        </div>
        <label class="abrir-vista"><span>Montado</span><input type="range" id="vista" min="0" max="100" value="0" aria-label="Vista explodida"><span>Desmontado</span></label>
      </div>
    </section>
    <dl class="wrap numeros">
      ${numero(nf(a.massa_sem_bateria_g), 'g', `sem bateria${parcial}`)}
      ${(d.componentes ?? []).some(c => /bateria/.test(c.id) && c.massa_g == null) ? numero('?', '', 'com bateria, falta pesar') : numero(nf(a.massa_com_bateria_g), 'g', `com bateria${parcial}`)}
      ${numero(Math.hypot(sim.cg_mm[0], sim.cg_mm[1]).toLocaleString('pt-BR', { maximumFractionDigits: 1 }), 'mm', 'CG fora do centro')}
      ${numero(nf(a.pendencias.length), '', a.pendencias.length === 1 ? 'medida a confirmar' : 'medidas a confirmar')}
    </dl>
    <section class="wrap secao duas">
      <h2 data-a>Regulamento</h2>
      <ul class="checagens">${a.regras.map(x => `<li data-a>${selo(x.status)}<div><b>${esc(x.nome)}</b><span>${esc(virgula(x.detalhe))}</span></div></li>`).join('')}</ul>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Especificação</h2>
      <dl class="ficha" data-a>${linhas.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </section>
    <section class="wrap secao">
      <h2 data-a>Peças e massas</h2>
      <div class="rolagem" data-a><table><thead><tr><th>Peça</th><th class="num">Massa</th><th>Fonte</th><th class="num">Envelope (mm)</th><th>Referência</th></tr></thead><tbody>${itens}</tbody></table></div>
      ${a.pendencias.length ? `<p class="sub nota" data-a>Falta pesar ou medir: ${a.pendencias.map(p => esc(semParenteses(p.item))).join(', ')}. Ao confirmar, troque a fonte para "medido" no drones.yaml.</p>` : ''}
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Melhorias abertas</h2>
      <div data-a>${abertas.length ? tabelaMelhorias(abertas, false) : `<p class="sub">Nenhuma por enquanto. <a href="#/melhorias/${d.id}">Registrar uma</a></p>`}</div>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Simulador</h2>
      <div data-a><p class="sub">CG em ${sim.cg_mm.map(v => nf(v, 1)).join(', ')} mm (x, y, z).${I ? '' : ' A inércia depende das massas que faltam.'} <a href="/api/drones/${d.id}/sim">JSON completo</a></p>
      <details><summary>Bloco inertial do Gazebo</summary><pre class="sdf">${esc(sim.sdf_inertial)}</pre></details></div>
    </section>`;
  const largo = matchMedia('(min-width: 900px)'), desvio = () => (largo.matches ? [0.17, 0] : [0, -0.14]);
  const vista = main.querySelector('#vista');
  ligarPalco(main.querySelector('#palco'), id, { desvio }).then(p => {
    if (!p) { vista.closest('label').hidden = true; return; }
    vista.oninput = () => { p.explodir(vista.value / 100); vista.style.setProperty('--v', `${vista.value}%`); };
    vista.oninput();
    const f = () => p.deslocar(...desvio()); largo.addEventListener('change', f); limpar.push(() => largo.removeEventListener('change', f));
  });
}

function paginaMissoes() {
  main.innerHTML = `<header class="wrap cab">
      <h1 data-a>Fases</h1>
      <p class="sub" data-a>O que cada fase pede, qual drone voa e onde está o código.</p></header>
    <section class="wrap secao topo0"><ul class="linhas">${(cache.missoes.fases ?? []).map(f => linhaFase(f, true)).join('')}</ul></section>`;
}

const LIMITES = { massa_max_g: ['Massa sem bateria', v => `até ${nf(v)} g`], entre_eixos_max_mm: ['Entre eixos', v => `até ${nf(v)} mm`],
  helice_max_pol: ['Hélice', v => `até ${v}"`], protetor_obrigatorio: ['Protetor de hélice', v => (v ? 'obrigatório' : 'opcional')] };
function paginaMissao(id) {
  const fases = cache.missoes.fases ?? [], f = fases.find(x => x.id === id);
  if (!f) { main.innerHTML = '<div class="wrap cab"><h1>Fase não encontrada</h1><p class="sub"><a href="#/missoes">Ver as fases</a></p></div>'; return; }
  const lim = Object.entries(f.limites ?? {}).map(([k, v]) => { const [n, t] = LIMITES[k] ?? [k.replace(/_/g, ' '), String]; return `<dt>${esc(n)}</dt><dd>${esc(t(v))}</dd>`; }).join('');
  const outra = fases.find(x => x.id === id + 1);
  main.innerHTML = `<header class="wrap cab">
      <h1 data-a>${esc(f.nome)}</h1>
      <p class="lead" data-a>${esc(f.resumo)}</p></header>
    <section class="wrap secao duas">
      <h2 data-a>Fase ${f.id}</h2>
      <dl class="ficha" data-a><dt>Drone</dt><dd><a href="#/drone/${f.drone}">${esc(nomeDrone(f.drone))}</a></dd>
        <dt>Pontuação máxima</dt><dd>${nf(f.pontuacao_max)} pontos</dd><dt>Situação</dt><dd>${seloFase(f.status)}</dd>${lim}
        <dt>Código</dt><dd><code>${esc(f.codigo)}</code></dd></dl>
    </section>
    <section class="wrap secao duas">
      <h2 data-a>Como o drone resolve</h2>
      <ol class="pipeline">${(f.pipeline ?? []).map(p => `<li data-a>${esc(p)}</li>`).join('')}</ol>
    </section>
    ${outra ? `<nav class="wrap secao" aria-label="Próxima fase"><a class="proxima" href="#/missao/${outra.id}" data-a><span>Fase ${outra.id}</span>${esc(outra.nome)}</a></nav>` : ''}`;
}

function tabelaMelhorias(lista, editavel) {
  const ordem = { alta: 0, media: 1, baixa: 2 }, ordSt = { andamento: 0, aberto: 1, feito: 2 };
  lista = [...lista].sort((a, b) => (ordSt[a.status] - ordSt[b.status]) || (ordem[a.prioridade] - ordem[b.prioridade]));
  const opc = (vals, atual) => vals.map(v => `<option value="${v}" ${v === atual ? 'selected' : ''}>${ROTULO[v]}</option>`).join('');
  const nome = m => `${esc(m.titulo)}${m.url ? ` <a class="ref" href="${esc(m.url)}" target="_blank" rel="noopener">#${m.id}</a>` : ''}`;
  const de = m => esc(m.drone === 'geral' ? 'Geral' : nomeDrone(m.drone));
  return `<div class="rolagem"><table${editavel ? ' class="empilha"' : ''}><thead><tr><th>Melhoria</th>${editavel ? '<th>Drone</th>' : ''}<th>Prioridade</th><th>Situação</th><th>Responsável</th></tr></thead><tbody>
    ${lista.map(m => editavel ? `<tr data-id="${m.id}" class="${m.status === 'feito' ? 'feita' : ''}"><td>${nome(m)}</td><td class="meta">${de(m)}</td>
      <td><select data-campo="prioridade" aria-label="Prioridade">${opc(['alta', 'media', 'baixa'], m.prioridade)}</select></td>
      <td><select data-campo="status" aria-label="Situação">${opc(['aberto', 'andamento', 'feito'], m.status)}</select></td>
      <td><input data-campo="responsavel" aria-label="Responsável" value="${esc(m.responsavel)}" placeholder="ninguém" size="14"></td></tr>`
    : `<tr><td>${nome(m)}</td><td>${ROTULO[m.prioridade]}</td><td>${selo(m.status === 'andamento' ? 'aviso' : 'neutro', ROTULO[m.status])}</td><td>${esc(m.responsavel) || 'ninguém'}</td></tr>`).join('')}</tbody></table></div>`;
}

async function paginaMelhorias(filtro) {
  const todas = await api('/melhorias');
  const opcoes = ['todos', ...cache.drones.map(d => d.id), 'geral'];
  const rotulo = o => ROTULO[o] ?? nomeDrone(o);
  const lista = filtro === 'todos' ? todas : todas.filter(m => m.drone === filtro);
  const conta = o => (o === 'todos' ? todas : todas.filter(m => m.drone === o)).filter(m => m.status !== 'feito').length;
  const c = cache.config ?? {};
  const origem = c.github
    ? `Cada item é uma <a href="https://github.com/${esc(c.org)}/${esc(c.repo_backlog)}/issues?q=label%3Amelhoria" target="_blank" rel="noopener">issue no GitHub</a>. O que muda aqui muda lá.`
    : 'Neste computador as melhorias ficam em data/melhorias.yaml, porque o GitHub não está configurado.';
  main.innerHTML = `<header class="wrap cab">
      <h1 data-a>Melhorias</h1><p class="sub" data-a>${origem}</p></header>
    <section class="wrap secao topo0">
      <form class="nova" id="nova" data-a>
        <input name="titulo" placeholder="O que dá para melhorar?" aria-label="Nova melhoria" required minlength="3" autocomplete="off">
        <select name="drone" aria-label="Drone">${opcoes.slice(1).map(o => `<option value="${o}" ${o === filtro ? 'selected' : ''}>${esc(rotulo(o))}</option>`).join('')}</select>
        <select name="prioridade" aria-label="Prioridade">${['alta', 'media', 'baixa'].map(p => `<option value="${p}" ${p === 'media' ? 'selected' : ''}>Prioridade ${ROTULO[p].toLowerCase()}</option>`).join('')}</select>
        <button class="botao principal">Adicionar</button>
      </form>
      <p id="msg" class="erro" role="alert"></p>
      <div class="filtros" role="group" aria-label="Filtrar por drone" data-a>${opcoes.map(o => `<button type="button" aria-pressed="${o === filtro}" data-f="${o}">${esc(rotulo(o))} <span>${conta(o)}</span></button>`).join('')}</div>
      <div data-a>${lista.length ? tabelaMelhorias(lista, true) : `<p class="vazio">Nada registrado${filtro === 'todos' ? '' : ` para ${esc(rotulo(filtro))}`}. Escreva a primeira melhoria no campo acima.</p>`}</div>
    </section>`;
  main.querySelectorAll('.filtros button').forEach(b => b.onclick = () => { location.hash = `#/melhorias/${b.dataset.f}`; });
  main.querySelector('#nova').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)), b = e.target.querySelector('button');
    b.disabled = true; b.textContent = 'Adicionando…';
    try { await api('/melhorias', { method: 'POST', body: f }); await paginaMelhorias(filtro); animarEntrada(); main.querySelector('#nova input').focus(); }
    catch (err) { main.querySelector('#msg').textContent = `Não deu para adicionar: ${err.message}`; b.disabled = false; b.textContent = 'Adicionar'; }
  };
  main.querySelectorAll('tr[data-id] [data-campo]').forEach(el => el.onchange = async () => {
    const id = el.closest('tr').dataset.id;
    try {
      await api(`/melhorias/${id}`, { method: 'PATCH', body: { [el.dataset.campo]: el.value } });
      if (el.dataset.campo === 'status') el.closest('tr').classList.toggle('feita', el.value === 'feito');
      el.classList.add('salvo'); setTimeout(() => el.classList.remove('salvo'), 1200);
      main.querySelector('#msg').textContent = '';
    } catch (err) { main.querySelector('#msg').textContent = `Não salvou: ${err.message}`; }
  });
}

window.addEventListener('hashchange', rota);
rota();
