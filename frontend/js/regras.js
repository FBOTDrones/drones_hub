// Cálculos de massa, CG e checagens do regulamento.
// Os limites vêm de data/missoes.yaml (campo "limites" de cada fase).

export function massaFrame(drone) {
  const itens = drone.frame?.massa_itens;
  if (!itens) return drone.frame?.massa_g ?? null;
  if (itens.some(i => i.massa_g == null)) return null;
  return itens.reduce((s, i) => s + i.massa_g, 0);
}

export function massaTotal(drone, { semBateria = false } = {}) {
  const mfr = massaFrame(drone);
  let total = mfr ?? 0;
  let faltando = mfr == null ? ['frame'] : [];
  for (const c of drone.componentes ?? []) {
    if (semBateria && c.bateria) continue;
    if (c.massa_g == null) { faltando.push(c.nome); continue; }
    total += c.massa_g;
  }
  return { total, faltando };
}

// CG em mm. "layout" = { id: { pos: [x,y,z] } }. O frame entra com CG na origem.
export function centroDeMassa(drone, layout) {
  let m = 0, sx = 0, sy = 0, sz = 0;
  // Mesmo modelo do backend: 40% do frame na origem, 60% nos motores (plano das hélices)
  const mf = massaFrame(drone) ?? 0;
  const zs = drone.frame?.helice_z_mm ?? [0];
  m += mf; sz += mf * 0.6 * (zs.reduce((a, b) => a + b, 0) / zs.length);
  for (const c of drone.componentes ?? []) {
    if (c.massa_g == null) continue;
    const p = layout?.[c.id]?.pos ?? [0, 0, 0];
    m += c.massa_g; sx += c.massa_g * p[0]; sy += c.massa_g * p[1]; sz += c.massa_g * p[2];
  }
  if (m === 0) return { x: 0, y: 0, z: 0, horizontal: 0 };
  const x = sx / m, y = sy / m, z = sz / m;
  return { x, y, z, horizontal: Math.hypot(x, y) };
}

// Junta os limites mais restritivos de todas as fases em que o drone compete.
export function limitesDoDrone(drone, fases) {
  const lim = {};
  for (const f of fases.filter(f => (drone.fases ?? []).includes(f.id))) {
    for (const [k, v] of Object.entries(f.limites ?? {})) {
      if (typeof v === 'boolean') lim[k] = lim[k] || v;
      else lim[k] = lim[k] == null ? v : Math.min(lim[k], v);
    }
  }
  return lim;
}

// Retorna [{ nome, status: ok|falha|aviso|medir, detalhe }]
export function checarRegras(drone, fases, layout) {
  const lim = limitesDoDrone(drone, fases);
  const r = [];

  if (lim.massa_max_g != null) {
    const { total, faltando } = massaTotal(drone, { semBateria: true });
    let status = total <= lim.massa_max_g ? 'ok' : 'falha';
    if (faltando.length && status === 'ok') status = 'medir';
    r.push({ nome: `Massa sem bateria ≤ ${lim.massa_max_g} g`, status,
      detalhe: `${total} g` + (faltando.length ? ` (sem massa: ${faltando.join(', ')})` : '') });
  }

  if (lim.entre_eixos_max_mm != null) {
    const v = drone.frame?.entre_eixos_mm;
    let status = v == null ? 'medir' : v < lim.entre_eixos_max_mm ? 'ok' : v === lim.entre_eixos_max_mm ? 'aviso' : 'falha';
    r.push({ nome: `Entre eixos ≤ ${lim.entre_eixos_max_mm} mm`, status,
      detalhe: v == null ? 'não medido' : `${v} mm` + (status === 'aviso' ? ' (no limite exato, sem margem na inspeção)' : '') });
  }

  if (lim.helice_max_pol != null) {
    const v = drone.helice_pol;
    r.push({ nome: `Hélice ≤ ${lim.helice_max_pol}"`, status: v == null ? 'medir' : v <= lim.helice_max_pol ? 'ok' : 'falha', detalhe: v == null ? 'não informado' : `${v}"` });
  }

  if (lim.protetor_obrigatorio) {
    r.push({ nome: 'Protetor de hélice', status: drone.protetor_helice ? 'ok' : 'falha', detalhe: drone.protetor_helice ? 'presente' : 'ausente' });
  }

  r.push({ nome: 'Kill switch físico', status: drone.kill_switch ? 'ok' : 'falha', detalhe: drone.kill_switch ? 'configurado' : 'ausente' });

  if (layout) {
    const cg = centroDeMassa(drone, layout);
    const tol = drone.cg_tolerancia_mm ?? 10;
    r.push({ nome: `CG horizontal ≤ ${tol} mm do centro (recomendação)`, status: cg.horizontal <= tol ? 'ok' : 'aviso',
      detalhe: `${cg.horizontal.toFixed(1)} mm (x ${cg.x.toFixed(1)}, y ${cg.y.toFixed(1)})` });
  }
  return r;
}

export const rotuloStatus = { ok: 'Atende', falha: 'Não atende', aviso: 'Atenção', medir: 'A medir' };
