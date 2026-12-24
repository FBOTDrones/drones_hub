// Palco: o drone montado a partir do CAD (frame + peças nas poses do layout salvo),
// num estúdio claro. Gira devagar, aceita arrastar e abre em vista explodida.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const rad = THREE.MathUtils.degToRad;
const paraThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const url = c => (c.startsWith('/') || c.startsWith('http') ? c : '/' + c);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const modelos = new Map();      // drone id -> Promise<THREE.Group>

// ---------- vista explodida ----------
// Quanto cada parte anda, em mm nos eixos do drone (x frente, y esquerda, z cima).
// A chave é o id do componente ou o começo do nome da parte dentro do frame.glb.
const canto = { fe: [1, 1], fd: [1, -1], te: [-1, 1], td: [-1, -1] };
const EXPLODE = {
  x500: {
    helice: 'canto:70:190', motor: 'canto:70:120', braco: 'canto:70:0',
    placa_superior: [0, 0, 80], jetson: [-20, 0, 190], pixhawk: [30, 0, 190],
    placa_inferior: [0, 0, -30], distribuidor: [0, 0, 25], trilhos: [0, 0, -85],
    regulador: [-120, 0, -20], telem: [-170, 0, 0], flow: [-150, 0, -90],
    bateria: [-110, 0, -150], zed2i: [150, 0, -40], webcam: [130, 0, -150], garra: [0, 0, -190], trem: [0, 0, -250],
  },
  drone2: { livox: [0, 0, 150], cube: [0, 0, -70], pi5: [0, 0, -120], regulador: [0, 110, -90], telem: [0, -110, -90], bateria: [0, 0, -190], flow: [90, 0, -230], webcam: [-60, 0, -260] },
};
function deslocamento(drone, nome) {
  const t = EXPLODE[drone] ?? {}, k = Object.keys(t).find(c => nome.startsWith(c)), v = t[k];
  if (!v) return new THREE.Vector3();
  if (Array.isArray(v)) return paraThree(v);
  const [, r, z] = v.split(':').map(Number), [sx, sy] = canto[nome.slice(k.length + 1, k.length + 3)] ?? [0, 0];
  return paraThree([sx * r, sy * r, z]);
}

function glb(caminho, escala) {
  return new Promise(ok => loader.load(url(caminho), g => { g.scene.scale.setScalar(escala ?? 1000); ok(g.scene); }, undefined, () => ok(null)));
}

export function montar(dados) {
  const id = dados.drone.id;
  if (!modelos.has(id)) modelos.set(id, (async () => {
    const d = dados.drone, fr = d.frame ?? {}, raiz = new THREE.Group();
    const tarefas = [];
    if (fr.modelo) tarefas.push(glb(fr.modelo, fr.modelo_escala).then(m => {
      if (!m) return;
      const g = new THREE.Group(); g.name = 'frame'; g.userData.peca = 'frame'; g.add(m); raiz.add(g);
      const esc = m.scale.x;
      m.traverse(o => {                                   // partes com nome: placa_superior.carbono, motor_fe.motor…
        const v = deslocamento(id, o.userData.name ?? o.name);
        if (v.lengthSq()) { o.userData.p0 = o.position.toArray(); o.userData.dp = v.divideScalar(esc).toArray(); }
      });
    }));
    for (const c of d.componentes ?? []) {
      const pose = dados.layout?.[c.id];
      if (!c.modelo || !pose) continue;
      tarefas.push(glb(c.modelo, c.modelo_escala).then(m => {
        if (!m) return;
        const g = new THREE.Group(); g.name = c.id; g.userData.peca = c.id; g.add(m);
        g.position.copy(paraThree(pose.pos));
        g.rotation.set(rad(pose.rot[0]), rad(pose.rot[2]), -rad(pose.rot[1]));
        g.userData.dp = deslocamento(id, c.id).toArray();
        raiz.add(g);
      }));
    }
    await Promise.all(tarefas);
    if (!raiz.children.length) throw new Error('nenhum modelo 3D carregou');
    const caixa = new THREE.Box3().setFromObject(raiz), centro = caixa.getCenter(new THREE.Vector3());
    for (const o of raiz.children) { o.position.sub(centro); o.userData.p0 = o.position.toArray(); }
    raiz.userData.raio = caixa.getSize(new THREE.Vector3()).length() / 2;
    return raiz;
  })().catch(e => { modelos.delete(id); throw e; }));
  return modelos.get(id);
}
export function esquecer() { modelos.clear(); }

// ---------- estúdio ----------
// Softboxes grandes: dão contorno aos tubos e às hélices sem escurecer o carbono.
export function estudio(renderer) {
  const e = new THREE.Scene(); e.background = new THREE.Color(0x8a8a89);
  const painel = (l, a, x, y, z, i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(l, a), new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i, i), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); e.add(m);
  };
  painel(8, 5, 0, 9, 1, 9); painel(2.2, 9, -9, 2, -3, 14); painel(2.2, 9, 9, 2, -4, 14); painel(10, 1.2, 0, 3, -10, 10); painel(6, 3, 3, 2, 10, 2.2);
  const pmrem = new THREE.PMREMGenerator(renderer), alvo = pmrem.fromScene(e, 0.02);
  pmrem.dispose(); e.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  return alvo;
}

const suave = t => t * t * (3 - 2 * t);

// Monta o palco em `el`. Devolve { trocar, explodir(0..1), destacar(id|null), deslocar(dx, dy), parar }.
// Lança erro se o navegador não tiver WebGL: quem chama deixa o pôster no lugar.
export function abrirPalco(el, { angulo = -0.5 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  const cena = new THREE.Scene(), luz = estudio(renderer);
  cena.environment = luz.texture;
  const chave = new THREE.DirectionalLight(0xffffff, 2); chave.position.set(-300, 900, 500); cena.add(chave);
  const camera = new THREE.PerspectiveCamera(26, 1, 10, 50000);
  const giro = new THREE.Group(); cena.add(giro);
  const reduzir = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let drone = null, vez = 0, raio = 400, abre = 0, alvoAbre = 0, dx = 0, dy = 0, L = 1, A = 1;
  let quadro = 0, visivel = true, sujo = true, ultimo = 0, arrasto = null, inercia = 0;
  giro.rotation.y = angulo;

  function aplicarAbertura() {
    const k = suave(abre);
    drone?.traverse(o => {
      const { p0, dp } = o.userData;
      if (p0 && dp) o.position.set(p0[0] + dp[0] * k, p0[1] + dp[1] * k, p0[2] + dp[2] * k);
    });
    const r = raio * (1 + (camera.aspect < 0.8 ? 0.62 : 0.42) * k);
    const cabe = camera.aspect < 0.9 ? Math.min(0.58, camera.aspect * 0.86) : Math.min(1, camera.aspect * 0.86);        // tela em pé: afasta até caber na largura
    const d = r * 0.86 / Math.sin(rad(camera.fov / 2)) / cabe;
    camera.position.set(d * 0.62, d * 0.30, d * 0.71); camera.lookAt(0, 0, 0);
  }
  function enquadrar() {
    camera.aspect = L / A;
    camera.setViewOffset(L, A, -dx * L, -dy * A, L, A);     // empurra o drone para o lado livre do texto
    aplicarAbertura(); sujo = true;
  }
  const obsTam = new ResizeObserver(() => {
    L = Math.max(1, el.clientWidth); A = Math.max(1, el.clientHeight);
    renderer.setSize(L, A, false); enquadrar();
  });
  obsTam.observe(el);
  const obsVis = new IntersectionObserver(es => { visivel = es[0].isIntersecting; if (visivel) agendar(); });
  obsVis.observe(el);

  function agendar() { if (!quadro && visivel) { ultimo = performance.now(); quadro = requestAnimationFrame(passo); } }
  function passo(t) {
    quadro = 0;
    const dt = Math.min(50, t - ultimo); ultimo = t;
    if (Math.abs(alvoAbre - abre) > 0.0005) { abre += reduzir ? alvoAbre - abre : (alvoAbre - abre) * Math.min(1, dt / 110); aplicarAbertura(); sujo = true; }
    if (!arrasto && drone) {
      if (Math.abs(inercia) > 1e-5) { giro.rotation.y += inercia * dt; inercia *= 0.94; sujo = true; }
      else if (!reduzir) { giro.rotation.y += dt * 0.00009; sujo = true; }
    }
    if (sujo && drone) { renderer.render(cena, camera); sujo = false; }
    if (visivel && document.visibilityState === 'visible') quadro = requestAnimationFrame(passo);
  }
  const aoVoltar = () => { if (document.visibilityState === 'visible') agendar(); };
  document.addEventListener('visibilitychange', aoVoltar);

  const c = renderer.domElement;
  c.addEventListener('pointerdown', e => { arrasto = { x: e.clientX, t: performance.now() }; inercia = 0; c.setPointerCapture(e.pointerId); });
  c.addEventListener('pointermove', e => {
    if (!arrasto) return;
    const d = (e.clientX - arrasto.x) * 0.006, agora = performance.now();
    giro.rotation.y += d; inercia = d / Math.max(8, agora - arrasto.t); arrasto = { x: e.clientX, t: agora }; sujo = true;
  });
  for (const ev of ['pointerup', 'pointercancel']) c.addEventListener(ev, () => { arrasto = null; });

  return {
    async trocar(dados) {
      const minha = ++vez, m = await montar(dados);
      if (minha !== vez) return;
      if (drone) giro.remove(drone);
      drone = m.clone(true);
      drone.traverse(o => { if (o.isMesh) o.material = o.material.clone(); });
      raio = m.userData.raio; giro.add(drone);
      enquadrar(); renderer.render(cena, camera); agendar();
    },
    explodir(v) { alvoAbre = Math.min(1, Math.max(0, v)); agendar(); },
    deslocar(x, y) { dx = x; dy = y; enquadrar(); agendar(); },
    destacar(id) {
      for (const g of drone?.children ?? []) {
        const apagado = id != null && g.userData.peca !== id;
        g.traverse(o => {
          if (!o.isMesh) return;
          const m = o.material; m.userData.op ??= m.opacity; m.userData.tr ??= m.transparent;
          m.transparent = apagado || m.userData.tr; m.opacity = apagado ? 0.08 * m.userData.op : m.userData.op; m.depthWrite = !apagado; m.needsUpdate = true;
        });
      }
      sujo = true; agendar();
    },
    parar() {
      vez++; visivel = false; cancelAnimationFrame(quadro); obsTam.disconnect(); obsVis.disconnect();
      document.removeEventListener('visibilitychange', aoVoltar);
      drone?.traverse(o => { if (o.isMesh) o.material.dispose(); });
      luz.dispose(); renderer.dispose(); c.remove();
    },
    canvas: c,
  };
}
