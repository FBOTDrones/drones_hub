// Planejador 3D: frame e peças em GLB, arrastar componentes e ver massa, CG,
// colisões e regras ao vivo. Salvar grava data/layouts/<drone>.yaml pelo backend.
// Convenção do drone: x frente, y esquerda, z cima (mm). No three.js: y é cima.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import yaml from 'js-yaml';
import { checarRegras, massaTotal, centroDeMassa, rotuloStatus } from './regras.js';
import { api, esc, invalidar, virgula } from './app.js';
import { estudio } from './vitrine.js';

const rad = THREE.MathUtils.degToRad, deg = THREE.MathUtils.radToDeg;
const paraThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const doThree = v => [v.x, -v.z, v.y];
const arred = (n, p = 0.1) => Math.round(Math.round(n / p) * p * 10) / 10;
const url = caminho => (caminho.startsWith('/') || caminho.startsWith('http') ? caminho : '/' + caminho);

export function abrirPlanejador(container, dados, fases, config = {}) {
  const drone = dados.drone;
  const fr = drone.frame ?? {};
  const salvo = structuredClone(dados.layout);
  const layout = structuredClone(dados.layout);
  let alterado = false;

  const publicado = !!config.somente_leitura;      // no site publicado, salvar abre um Pull Request
  container.innerHTML = `<div class="planejador">
      <div id="cena"><div class="carregando-3d" id="carreg">Carregando as peças…</div>
        <div class="vistas">
          <div class="grupo" role="group" aria-label="Vista">${[['3d', '3D'], ['cima', 'Cima'], ['lado', 'Lado'], ['frente', 'Frente']].map(([v, t]) => `<button type="button" data-vista="${v}" aria-pressed="${v === '3d'}">${t}</button>`).join('')}</div>
          <div class="grupo" role="group" aria-label="Mostrar"><button type="button" id="discos" aria-pressed="true">Área das hélices</button><button type="button" id="envelope" aria-pressed="false">Caixas</button></div>
        </div>
        <div class="dica">Clique numa peça e arraste. <b>T</b> move, <b>R</b> gira, <b>Esc</b> solta, <b>Ctrl+S</b> salva</div></div>
      <aside class="lateral">
        <a class="voltar" href="#/drone/${drone.id}">Voltar à ficha</a>
        <h1>${esc(drone.nome.replace(/\s*\(.*\)/, '').replace('Holybro ', ''))}</h1>
        <div class="botoes">
          <button class="botao principal" id="salvar">${publicado ? 'Enviar para revisão' : 'Salvar layout'}</button>
          <button class="botao" id="desfazer">Desfazer</button>
        </div>
        <p class="meta" id="estado" role="status"></p>
        <div id="editor"></div>
        <div class="resumo" id="resumo"></div>
        <h2>Regulamento</h2><ul class="lista-regras" id="regras"></ul>
        <h2>Peças</h2><ul class="comps" id="comps"></ul>
        <details><summary>Encaixe e arquivo</summary><div class="ajustes">
          <label>Passo do movimento <select id="snapGrade"><option value="0">livre</option><option value="1">1 mm</option><option value="5" selected>5 mm</option><option value="10">10 mm</option></select></label>
          <label>Passo do giro <select id="snapRot"><option value="0">livre</option><option value="15" selected>15°</option><option value="45">45°</option><option value="90">90°</option></select></label>
          <label>Encostar em superfícies <input type="checkbox" id="snapSup" checked></label>
          <label>Alinhar ao eixo central <input type="checkbox" id="snapCentro" checked></label>
          <div class="acoes" style="margin:0"><button class="botao fino" id="baixar">Baixar YAML</button><button class="botao fino" id="pr" hidden>Enviar para revisão</button></div>
        </div></details>
      </aside></div>`;

  // ---------- cena ----------
  const elCena = container.querySelector('#cena');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  elCena.prepend(renderer.domElement);

  const cena = new THREE.Scene();
  cena.background = new THREE.Color('#e3e4e4');
  const luz = estudio(renderer);
  cena.environment = luz.texture;
  const sol = new THREE.DirectionalLight(0xffffff, 1.6); sol.position.set(300, 900, 500); cena.add(sol);

  const camera = new THREE.PerspectiveCamera(40, 1, 1, 30000);
  camera.position.set(620, 430, 680);
  const baseZ = fr.base_z_mm ?? -150;
  const grade = new THREE.GridHelper(1400, 28, 0xb4b7b8, 0xcfd1d1);
  grade.position.y = baseZ; cena.add(grade);
  cena.add(eixos(baseZ));

  const orbita = new OrbitControls(camera, renderer.domElement);
  orbita.target.set(0, -40, 0); orbita.enableDamping = true; orbita.update();

  const gizmo = new TransformControls(camera, renderer.domElement);
  gizmo.setTranslationSnap(5); gizmo.setRotationSnap(rad(15)); gizmo.setSize(0.8);
  cena.add(gizmo);
  gizmo.addEventListener('dragging-changed', e => { orbita.enabled = !e.value; });

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let pendentes = 0;
  const fimCarga = () => { if (--pendentes <= 0) container.querySelector('#carreg')?.remove(); };
  function carregar(caminho, ok, falha) {
    pendentes++;
    loader.load(url(caminho), g => { ok(g); fimCarga(); }, undefined, () => { console.warn('Falha ao carregar', caminho); falha?.(); fimCarga(); });
  }

  // ---------- frame ----------
  const eixoMm = fr.entre_eixos_mm ?? fr.entre_eixos_desenho_mm ?? 300;
  const R = eixoMm / 2;
  const rHel = (drone.helice_pol ?? 5) * 25.4 / 2;
  const helices = [];
  const frame = new THREE.Group(); cena.add(frame);
  const discos = new THREE.Group(); cena.add(discos);
  for (let i = 0; i < 4; i++) {
    const a = rad(45 + 90 * i), x = R * Math.cos(a), y = R * Math.sin(a);
    for (const z of fr.helice_z_mm ?? [25]) {
      helices.push({ centro: [x, y, z], raio: rHel });
      const disco = new THREE.Mesh(new THREE.CircleGeometry(rHel, 64),
        new THREE.MeshBasicMaterial({ color: 0x131315, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
      disco.rotation.x = -Math.PI / 2; disco.position.copy(paraThree([x, y, z])); discos.add(disco);
    }
  }
  if (fr.modelo) carregar(fr.modelo, g => { g.scene.scale.setScalar(fr.modelo_escala ?? 1000); frame.add(g.scene); }, frameSimples);
  else frameSimples();

  function frameSimples() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: .6 });
    frame.add(new THREE.Mesh(new THREE.BoxGeometry(R * 0.55, 4, R * 0.55), mat));
    for (let i = 0; i < 4; i++) {
      const a = rad(45 + 90 * i);
      const b = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, R, 12), mat);
      b.rotation.z = Math.PI / 2; b.rotation.y = -a; b.position.copy(paraThree([R * Math.cos(a) / 2, R * Math.sin(a) / 2, 0]));
      frame.add(b);
    }
  }

  // ---------- componentes ----------
  const grupos = {};
  const envelopes = [];
  for (const c of drone.componentes ?? []) {
    const g = new THREE.Group(); g.userData.id = c.id;
    const env = caixaEnvelope(c);
    g.add(env); envelopes.push(env); g.userData.env = env;
    if (c.modelo) {
      env.visible = false;
      carregar(c.modelo, gltf => {
        gltf.scene.scale.setScalar(c.modelo_escala ?? 1000);
        gltf.scene.traverse(o => { if (o.isMesh) o.material = o.material.clone(); });
        g.add(gltf.scene); atualizar();
      }, () => { env.visible = true; });
    }
    aplicarPose(g, layout[c.id]);
    grupos[c.id] = g; cena.add(g);
  }
  let mostrarEnvelope = false;

  function caixaEnvelope(c) {
    const [dx, dy, dz] = c.dim_mm ?? [30, 30, 30];
    const geo = new THREE.BoxGeometry(dx, dz, dy);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: c.cor ?? '#888', roughness: .55, transparent: true, opacity: .35, depthWrite: false }));
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: c.cor ?? '#888' })));
    mesh.userData.envelope = true;
    return mesh;
  }

  // CG
  const cg = new THREE.Group();
  cg.add(new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), new THREE.MeshBasicMaterial({ color: 0xfe5000, depthTest: false })));
  const linhaCg = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]),
    new THREE.LineDashedMaterial({ color: 0xfe5000, dashSize: 8, gapSize: 6 }));
  cg.add(linhaCg); cg.renderOrder = 10; cena.add(cg);

  function aplicarPose(g, l) {
    g.position.copy(paraThree(l.pos));
    g.rotation.set(rad(l.rot[0]), rad(l.rot[2]), -rad(l.rot[1]));
  }
  function lerPose(g) {
    return { pos: doThree(g.position).map(v => arred(v)), rot: [deg(g.rotation.x), -deg(g.rotation.z), deg(g.rotation.y)].map(v => arred(v) || 0) };
  }

  // ---------- colisões ----------
  const nomeDe = id => drone.componentes.find(c => c.id === id)?.nome ?? id;
  function caixaDe(g) {
    // Usa o modelo quando carregado; o envelope só quando não há modelo
    const b = new THREE.Box3();
    g.updateMatrixWorld(true);
    const temModelo = g.children.length > 1;
    g.traverse(o => { if (o.isMesh && !(temModelo && o.userData.envelope)) b.expandByObject(o); });
    return b.isEmpty() ? new THREE.Box3().setFromObject(g) : b;
  }
  function calcularColisoes() {
    const caixas = {};
    for (const [id, g] of Object.entries(grupos)) caixas[id] = caixaDe(g).expandByScalar(-0.5);
    const res = {}, ids = Object.keys(caixas);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
      if (caixas[ids[i]].intersectsBox(caixas[ids[j]])) {
        (res[ids[i]] ??= []).push(nomeDe(ids[j])); (res[ids[j]] ??= []).push(nomeDe(ids[i]));
      }
    for (const id of ids) {
      const a = doThree(caixas[id].min), b = doThree(caixas[id].max);
      const [x0, x1, y0, y1, z0, z1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[2], b[2])];
      if (helices.some(h => {
        const px = THREE.MathUtils.clamp(h.centro[0], x0, x1), py = THREE.MathUtils.clamp(h.centro[1], y0, y1);
        return Math.hypot(px - h.centro[0], py - h.centro[1]) < h.raio && z1 > h.centro[2] - 12 && z0 < h.centro[2] + 12;
      })) (res[id] ??= []).push('disco da hélice');
      if (z0 < baseZ) (res[id] ??= []).push('abaixo do trem de pouso');
    }
    return res;
  }

  // ---------- painel ----------
  const $ = s => container.querySelector(s);
  let selecionado = null, colisoes = {};

  function atualizar() {
    for (const [id, g] of Object.entries(grupos)) layout[id] = lerPose(g);
    alterado = JSON.stringify(layout) !== JSON.stringify(salvo);
    $('#estado').innerHTML = (alterado ? '<span style="color:var(--aviso)">Há mudanças não salvas</span>' : 'Tudo salvo')
      + (ultimoEncaixe && selecionado ? `. Encostado em <b>${esc(ultimoEncaixe)}</b>` : '');
    colisoes = calcularColisoes();
    const c = centroDeMassa(drone, layout);
    cg.position.copy(paraThree([c.x, c.y, c.z]));
    linhaCg.geometry.setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, baseZ - c.z, 0)]); linhaCg.computeLineDistances();
    const ms = massaTotal(drone, { semBateria: true }), mc = massaTotal(drone);
    const n = (v, c = 0) => v.toLocaleString('pt-BR', { maximumFractionDigits: c });
    $('#resumo').innerHTML = `
      <div><b>${n(ms.total)} g</b><span>sem bateria${ms.faltando.length ? ', incompleta' : ''}</span></div>
      <div><b>${n(mc.total)} g</b><span>com bateria${mc.faltando.length ? ', incompleta' : ''}</span></div>
      <div><b>${n(c.horizontal, 1)} mm</b><span>CG fora do centro</span></div>
      <div><b>${n(c.z)} mm</b><span>altura do CG</span></div>`;
    const regras = checarRegras(drone, fases, layout);
    const nCol = Object.keys(colisoes).length;
    regras.push({ nome: 'Peças sem conflito', status: nCol ? 'falha' : 'ok', detalhe: nCol ? `${nCol} em conflito` : 'nenhuma se encosta' });
    $('#regras').innerHTML = regras.map(r => `<li><span class="selo ${r.status}"><span><b>${esc(r.nome)}</b><br><span class="meta">${rotuloStatus[r.status]}: ${esc(virgula(r.detalhe))}</span></span></span></li>`).join('');
    $('#comps').innerHTML = (drone.componentes ?? []).map(comp => `<li class="${selecionado === comp.id ? 'sel' : ''} ${colisoes[comp.id] ? 'colide' : ''}">
        <button type="button" data-id="${comp.id}" aria-pressed="${selecionado === comp.id}"${colisoes[comp.id] ? ` title="Conflito com ${esc(colisoes[comp.id].join(', '))}"` : ''}>
        <span>${esc(comp.nome)}</span><span class="meta">${colisoes[comp.id] ? 'conflito' : comp.massa_g == null ? 'a pesar' : `${n(comp.massa_g, 1)} g`}</span></button></li>`).join('');
    $('#comps').querySelectorAll('button').forEach(b => b.onclick = () => selecionar(b.dataset.id === selecionado ? null : b.dataset.id));
    $('#salvar').disabled = !alterado; $('#desfazer').disabled = !alterado;
    for (const [id, g] of Object.entries(grupos)) g.traverse(o => {
      if (o.isMesh && o.material?.emissive) o.material.emissive.set(colisoes[id] ? 0x661111 : id === selecionado ? 0x3a1800 : 0x000000);
    });
    desenharEditor();
  }

  function desenharEditor() {
    if (!selecionado) { $('#editor').innerHTML = ''; return; }
    const l = layout[selecionado];
    const campo = (rot, i, txt) => `<label>${txt}<input type="number" step="${rot ? 15 : 5}" data-t="${rot ? 'rot' : 'pos'}" data-i="${i}" value="${(rot ? l.rot : l.pos)[i]}"></label>`;
    $('#editor').innerHTML = `<h2>${esc(nomeDe(selecionado).replace(/\s*\(.*?\)/g, ''))}</h2>
      <div class="editor">${campo(0, 0, 'x, frente')}${campo(0, 1, 'y, esquerda')}${campo(0, 2, 'z, cima')}
      ${campo(1, 0, 'giro x')}${campo(1, 1, 'giro y')}${campo(1, 2, 'giro z')}</div>
      ${colisoes[selecionado] ? `<p class="meta" style="color:var(--falha);margin:.8rem 0 0">Conflito com ${esc(colisoes[selecionado].join(', '))}</p>` : ''}`;
    $('#editor').querySelectorAll('input').forEach(inp => inp.onchange = () => {
      const v = Number(inp.value); if (!Number.isFinite(v)) return;
      layout[selecionado][inp.dataset.t][Number(inp.dataset.i)] = v;
      aplicarPose(grupos[selecionado], layout[selecionado]); atualizar();
    });
  }

  function selecionar(id) {
    selecionado = id ?? null;
    if (selecionado) gizmo.attach(grupos[selecionado]); else gizmo.detach();
    atualizar();
  }
  // ---------- snap ----------
  const snap = { grade: 5, sup: true, centro: true, tol: 12 };
  let ultimoEncaixe = '';
  function limitesDrone(obj) {
    obj.updateWorldMatrix(true, true);
    const b = new THREE.Box3().setFromObject(obj);
    const a = doThree(b.min), c = doThree(b.max);
    return { x: [Math.min(a[0], c[0]), Math.max(a[0], c[0])], y: [Math.min(a[1], c[1]), Math.max(a[1], c[1])], z: [Math.min(a[2], c[2]), Math.max(a[2], c[2])] };
  }
  function superficiesCandidatas(idAtual) {
    const lista = (fr.superficies ?? []).map(s => ({ ...s }));
    for (const [id, g] of Object.entries(grupos)) {
      if (id === idAtual) continue;
      const l = limitesDrone(g.userData.env);
      lista.push({ nome: `topo de ${nomeDe(id)}`, z_mm: l.z[1], lado: 'cima', x: l.x, y: l.y });
      lista.push({ nome: `fundo de ${nomeDe(id)}`, z_mm: l.z[0], lado: 'baixo', x: l.x, y: l.y });
    }
    return lista;
  }
  function aplicarSnap(id) {
    const g = grupos[id];
    const pose = lerPose(g);
    let rotulo = '';
    if (snap.centro) {
      if (Math.abs(pose.pos[1]) < 8 && pose.pos[1] !== 0) { pose.pos[1] = 0; rotulo = 'eixo central'; }
      if (Math.abs(pose.pos[0]) < 8 && pose.pos[0] !== 0) { pose.pos[0] = 0; rotulo = 'eixo central'; }
    }
    if (snap.sup) {
      aplicarPose(g, pose);
      const l = limitesDrone(g.userData.env);
      let melhor = null;
      for (const s of superficiesCandidatas(id)) {
        if (pose.pos[0] < s.x[0] || pose.pos[0] > s.x[1] || pose.pos[1] < s.y[0] || pose.pos[1] > s.y[1]) continue;
        const d = s.lado === 'cima' ? l.z[0] - s.z_mm : l.z[1] - s.z_mm;
        if (Math.abs(d) <= snap.tol && (!melhor || Math.abs(d) < Math.abs(melhor.d))) melhor = { d, s };
      }
      if (melhor) { pose.pos[2] = arred(pose.pos[2] - melhor.d); rotulo = melhor.s.nome; }
    }
    aplicarPose(g, pose);
    ultimoEncaixe = rotulo;
  }
  gizmo.addEventListener('objectChange', () => {
    if (selecionado && gizmo.getMode() === 'translate') aplicarSnap(selecionado);
    atualizar();
  });

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  let inicio = null;
  renderer.domElement.addEventListener('pointerdown', e => { inicio = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!inicio || Math.hypot(e.clientX - inicio[0], e.clientY - inicio[1]) > 4 || gizmo.dragging) return;
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObjects(Object.values(grupos), true).find(h => h.object.visible);
    if (!hit) { if (!gizmo.axis) selecionar(null); return; }
    let o = hit.object; while (o && !o.userData.id) o = o.parent;
    if (o) selecionar(o.userData.id);
  });

  async function salvar() {
    $('#salvar').disabled = true; $('#estado').textContent = 'Salvando…';
    try {
      await api(`/drones/${drone.id}/layout`, { method: 'PUT', body: { componentes: layout } });
      Object.assign(salvo, structuredClone(layout)); invalidar();
      atualizar();
      $('#estado').innerHTML = `<span style="color:var(--ok)">Layout salvo.</span>`;
    } catch (e) { $('#estado').innerHTML = `<span style="color:var(--falha)">Erro ao salvar: ${esc(e.message)}</span>`; }
    $('#salvar').disabled = !alterado;
  }

  // No site publicado (somente leitura) salvar = abrir Pull Request no drones_description.
  async function abrirPR() {
    const descricao = prompt('O que mudou no layout? O texto vai no Pull Request.', '');
    if (descricao === null) return;
    $('#estado').textContent = 'Enviando…';
    try {
      const r = await api(`/drones/${drone.id}/layout/pr`, { method: 'POST', body: { componentes: layout, descricao } });
      Object.assign(salvo, structuredClone(layout)); atualizar();
      $('#estado').innerHTML = `<span style="color:var(--ok)">Enviado como PR #${r.numero}.</span> Quando for aprovado, o site atualiza sozinho. <a href="${esc(r.url)}" target="_blank" rel="noopener">Ver no GitHub</a>`;
    } catch (e) { $('#estado').innerHTML = `<span style="color:var(--falha)">Erro: ${esc(e.message)}</span>`; }
  }
  const salvarAgora = () => (config.somente_leitura ? abrirPR() : salvar());

  function teclas(e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (alterado) salvarAgora(); return; }
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 't' || e.key === 'T') gizmo.setMode('translate');
    if (e.key === 'r' || e.key === 'R') gizmo.setMode('rotate');
    if (e.key === 'Escape') selecionar(null);
  }
  window.addEventListener('keydown', teclas);
  const avisoSair = e => { if (alterado) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', avisoSair);

  $('#salvar').onclick = salvarAgora;
  $('#snapGrade').onchange = e => { snap.grade = Number(e.target.value); gizmo.setTranslationSnap(snap.grade || null); };
  $('#snapRot').onchange = e => { const v = Number(e.target.value); gizmo.setRotationSnap(v ? rad(v) : null); };
  $('#snapSup').onchange = e => { snap.sup = e.target.checked; };
  $('#snapCentro').onchange = e => { snap.centro = e.target.checked; };
  if (config.github && !publicado) { $('#pr').hidden = false; $('#pr').onclick = abrirPR; }
  $('#desfazer').onclick = () => {
    for (const c of drone.componentes ?? []) { layout[c.id] = structuredClone(salvo[c.id]); aplicarPose(grupos[c.id], layout[c.id]); }
    ultimoEncaixe = ''; atualizar();
  };
  const VISTAS = { '3d': [620, 430, 680], cima: [0, 1250, 0.01], lado: [0, 0, 1250], frente: [1250, 0, 0.01] };
  container.querySelectorAll('[data-vista]').forEach(b => b.onclick = () => {
    container.querySelectorAll('[data-vista]').forEach(x => x.setAttribute('aria-pressed', x === b));
    camera.position.set(...VISTAS[b.dataset.vista]); orbita.target.set(0, b.dataset.vista === '3d' ? -40 : 0, 0);
  });
  orbita.addEventListener('start', () => container.querySelectorAll('[data-vista]').forEach(x => x.setAttribute('aria-pressed', 'false')));
  $('#discos').onclick = e => { discos.visible = !discos.visible; e.currentTarget.setAttribute('aria-pressed', discos.visible); };
  $('#envelope').onclick = e => {
    mostrarEnvelope = !mostrarEnvelope; e.currentTarget.setAttribute('aria-pressed', mostrarEnvelope);
    for (const env of envelopes) env.visible = mostrarEnvelope || env.parent.children.length === 1;
  };
  $('#baixar').onclick = () => {
    const txt = `# Layout do ${drone.nome}. Posição [x, y, z] em mm e rotação [rx, ry, rz] em graus.\n` + yaml.dump({ componentes: layout }, { flowLevel: 2 });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/yaml' })); a.download = `${drone.id}.yaml`; a.click();
  };

  const redimensionar = () => {
    const { clientWidth: w, clientHeight: h } = elCena;
    renderer.setSize(w, h); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix();
  };
  const obs = new ResizeObserver(redimensionar); obs.observe(elCena); redimensionar();
  let quadro = 0;
  (function laco() { quadro = requestAnimationFrame(laco); orbita.update(); renderer.render(cena, camera); })();
  atualizar();
  window.__planejador = { aplicarSnap, selecionar, layout, grupos, aplicarPose, atualizar };  // usado nos testes

  const podeSair = () => !alterado || confirm('Há mudanças não salvas no layout. Sair mesmo assim?');
  function fechar() {
    cancelAnimationFrame(quadro); obs.disconnect();
    window.removeEventListener('keydown', teclas); window.removeEventListener('beforeunload', avisoSair);
    gizmo.dispose(); orbita.dispose(); luz.dispose(); renderer.dispose();
  }
  return { fechar, podeSair };
}

function eixos(baseZ) {
  const g = new THREE.Group(), o = new THREE.Vector3(-560, baseZ + 2, 560);
  g.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), o, 110, 0xf85149, 16, 10));   // x frente
  g.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), o, 110, 0x3fb950, 16, 10));  // y esquerda
  g.add(new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), o, 110, 0x58a6ff, 16, 10));   // z cima
  return g;
}
