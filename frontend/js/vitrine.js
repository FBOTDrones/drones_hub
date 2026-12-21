// Vitrine: monta o drone (frame + peças nas poses do layout salvo) e
// (1) gira ao vivo num canvas ou (2) tira uma "foto" PNG para os cards.
// As imagens do site são renders do nosso próprio CAD, sempre iguais ao layout atual.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const rad = THREE.MathUtils.degToRad;
const paraThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const url = c => (c.startsWith('/') || c.startsWith('http') ? c : '/' + c);
const loader = new GLTFLoader();
const modelos = new Map();      // drone id -> Promise<THREE.Group>
const fotos = new Map();        // chave -> Promise<dataURL>

function glb(caminho, escala) {
  return new Promise(ok => loader.load(url(caminho), g => { g.scene.scale.setScalar(escala ?? 1000); ok(g.scene); }, undefined, () => ok(null)));
}

export function montar(dados) {
  const id = dados.drone.id;
  if (!modelos.has(id)) modelos.set(id, (async () => {
    const d = dados.drone, fr = d.frame ?? {}, raiz = new THREE.Group();
    const tarefas = [];
    if (fr.modelo) tarefas.push(glb(fr.modelo, fr.modelo_escala).then(m => m && raiz.add(m)));
    for (const c of d.componentes ?? []) {
      const pose = dados.layout?.[c.id];
      if (!c.modelo || !pose) continue;
      tarefas.push(glb(c.modelo, c.modelo_escala).then(m => {
        if (!m) return;
        const g = new THREE.Group(); g.add(m);
        g.position.copy(paraThree(pose.pos));
        g.rotation.set(rad(pose.rot[0]), rad(pose.rot[2]), -rad(pose.rot[1]));
        raiz.add(g);
      }));
    }
    await Promise.all(tarefas);
    // centraliza no meio da caixa, para girar em torno do próprio drone
    const caixa = new THREE.Box3().setFromObject(raiz), centro = caixa.getCenter(new THREE.Vector3());
    raiz.children.forEach(o => o.position.sub(centro));
    raiz.userData.raio = caixa.getSize(new THREE.Vector3()).length() / 2;
    return raiz;
  })());
  return modelos.get(id);
}

function palco(renderer) {
  const cena = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  cena.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const chave = new THREE.DirectionalLight(0xfff4e6, 2.2); chave.position.set(-400, 900, 600); cena.add(chave);
  const recorte = new THREE.DirectionalLight(0xffffff, 1.4); recorte.position.set(600, 200, -800); cena.add(recorte);
  cena.add(new THREE.AmbientLight(0xffffff, 0.15));
  return { cena, pmrem };
}

function enquadrar(camera, raio, vista) {
  const d = raio / Math.sin(rad(camera.fov / 2)) * (vista === 'cima' ? 0.95 : 1.02);
  if (vista === 'cima') camera.position.set(0, d, 0.001);
  else camera.position.set(d * 0.62, d * 0.34, d * 0.71);
  camera.lookAt(0, 0, 0);
}

// Render ao vivo, girando devagar. Devolve a função que para e libera a GPU.
export function aoVivo(el, dados) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  const { cena, pmrem } = palco(renderer);
  const camera = new THREE.PerspectiveCamera(28, 1, 1, 50000);
  const giro = new THREE.Group(); cena.add(giro);
  let parado = false, quadro = 0, raio = 400, alvo = null;
  const reduzir = matchMedia('(prefers-reduced-motion: reduce)').matches;

  montar(dados).then(m => {
    if (parado) return;
    alvo = m.clone(); raio = m.userData.raio; giro.add(alvo);
    giro.rotation.y = -0.5; giro.scale.setScalar(0.94);
    enquadrar(camera, raio); el.classList.add('pronto');
  });
  const ajustar = () => {
    const w = el.clientWidth, h = el.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  const obs = new ResizeObserver(ajustar); obs.observe(el); ajustar();
  const t0 = performance.now();
  (function loop(t) {
    if (parado) return;
    if (alvo && !reduzir) {
      giro.rotation.y = -0.5 + (t - t0) * 0.00012;
      const e = Math.min(1, (t - t0) / 1400); giro.scale.setScalar(0.94 + 0.06 * (1 - (1 - e) ** 3));   // chega devagar
    }
    renderer.render(cena, camera);
    quadro = requestAnimationFrame(loop);
  })(t0);
  return () => { parado = true; cancelAnimationFrame(quadro); obs.disconnect(); pmrem.dispose(); renderer.dispose(); renderer.domElement.remove(); };
}

// "Foto" estática para cards e ícones (um renderer compartilhado, reaproveitado).
let rFoto = null, pFoto = null;
export function foto(dados, { largura = 900, altura = 640, vista = 'perspectiva' } = {}) {
  const k = `${dados.drone.id}:${vista}:${largura}x${altura}`;
  if (!fotos.has(k)) fotos.set(k, montar(dados).then(m => {
    if (!rFoto) {
      rFoto = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      rFoto.toneMapping = THREE.ACESFilmicToneMapping; pFoto = palco(rFoto);
    }
    rFoto.setPixelRatio(1); rFoto.setSize(largura, altura, false);
    const camera = new THREE.PerspectiveCamera(28, largura / altura, 1, 50000);
    const copia = m.clone(); copia.rotation.y = vista === 'cima' ? -Math.PI / 4 : 0;
    pFoto.cena.add(copia); enquadrar(camera, m.userData.raio * (largura < 200 ? 0.8 : 0.72), vista);
    rFoto.render(pFoto.cena, camera);
    const img = rFoto.domElement.toDataURL('image/png');
    pFoto.cena.remove(copia);
    return img;
  }));
  return fotos.get(k);
}

export function esquecer() { modelos.clear(); fotos.clear(); }
