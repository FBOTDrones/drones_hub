"""API do drones_hub.

Rodar (dentro do workspace drones_ws/src):  uvicorn backend.app:app --reload --port 8000
Docs: http://localhost:8000/docs
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from . import armazenamento as db
from . import github as gh

try:  # instalado com: pip install -e ../drones_description
    from drones_description import fisica
except ImportError:  # fallback: repositório irmão no workspace
    for _p in (db.pasta_description(), Path(__file__).resolve().parents[2] / "drones_description"):
        sys.path.insert(0, str(_p))
    from drones_description import fisica  # type: ignore

RAIZ = Path(__file__).resolve().parents[1]
app = FastAPI(title="FBOT Drones Hub", version="0.3.0",
              description="Drones, missões, layout 3D, física e integração com o GitHub da equipe de drones da FBOT.")


class Pose(BaseModel):
    pos: list[float] = Field(min_length=3, max_length=3)
    rot: list[float] = Field(default_factory=lambda: [0, 0, 0], min_length=3, max_length=3)

    @field_validator("pos")
    @classmethod
    def limite(cls, v):
        if any(abs(x) > 2000 for x in v):
            raise ValueError("posição fora de ±2000 mm")
        return v


class Layout(BaseModel):
    componentes: dict[str, Pose]


class LayoutPR(Layout):
    descricao: str = Field(default="", max_length=2000)


Status = Literal["aberto", "andamento", "feito"]
Prioridade = Literal["alta", "media", "baixa"]


class MelhoriaNova(BaseModel):
    drone: str
    titulo: str = Field(min_length=3, max_length=200)
    prioridade: Prioridade = "media"
    status: Status = "aberto"
    responsavel: str = ""


class MelhoriaEdicao(BaseModel):
    titulo: str | None = Field(default=None, min_length=3, max_length=200)
    prioridade: Prioridade | None = None
    status: Status | None = None
    responsavel: str | None = None


def _drone_ou_404(drone_id: str) -> dict:
    d = db.drone(drone_id)
    if d is None:
        raise HTTPException(404, f"drone '{drone_id}' não existe")
    return d


def _layout_completo(d: dict, salvo: dict | None = None) -> dict:
    salvo = db.layout(d["id"]) if salvo is None else salvo
    return {c["id"]: {"pos": list((salvo.get(c["id"]) or {}).get("pos", [0, 0, 0])),
                      "rot": list((salvo.get(c["id"]) or {}).get("rot", [0, 0, 0]))} for c in d.get("componentes", [])}


def _validar(d: dict, corpo: Layout) -> dict:
    ids = {c["id"] for c in d.get("componentes", [])}
    extra = set(corpo.componentes) - ids
    if extra:
        raise HTTPException(422, f"componentes desconhecidos: {sorted(extra)}")
    return {k: {"pos": [round(x, 1) for x in v.pos], "rot": [round(x, 1) for x in v.rot]} for k, v in corpo.componentes.items()}


def _analise(d: dict, layout: dict) -> dict:
    fases = db.missoes().get("fases", [])
    ms, falt = fisica.massa(d, sem_bateria=True)
    mc, _ = fisica.massa(d)
    return {"massa_sem_bateria_g": ms, "massa_com_bateria_g": mc, "faltando": falt,
            "inercial": fisica.inercial(d, layout), "regras": fisica.regras(d, fases, layout),
            "limites": fisica.limites(d, fases), "pendencias": fisica.pendencias(d),
            "massa_frame_g": fisica.massa_frame(d)}


def _gh(fn, *a):
    try:
        return fn(*a)
    except gh.ErroGitHub as e:
        raise HTTPException(502, str(e)) from e


# ---------------- rotas ----------------

@app.get("/api/saude")
def saude():
    return {"ok": True, "description": str(db.pasta_description()), "dados": str(db.pasta_dados())}


@app.get("/api/config")
def config():
    return {"github": gh.configurado(), "org": gh.org() or None,
            "repo_backlog": gh.repo_backlog(), "repo_description": gh.repo_description()}


@app.get("/api/drones")
def listar_drones():
    out = []
    for d in db.drones():
        a = _analise(d, _layout_completo(d))
        pior = next((s for s in ("falha", "medir", "aviso") if any(r["status"] == s for r in a["regras"])), "ok")
        out.append({**d, "resumo_regras": pior, "n_pendencias": len(a["pendencias"])})
    return out


@app.get("/api/drones/{drone_id}")
def obter_drone(drone_id: str):
    d = _drone_ou_404(drone_id)
    layout = _layout_completo(d)
    return {"drone": d, "layout": layout, "analise": _analise(d, layout)}


@app.get("/api/drones/{drone_id}/layout")
def obter_layout(drone_id: str):
    return _layout_completo(_drone_ou_404(drone_id))


@app.put("/api/drones/{drone_id}/layout")
def salvar_layout(drone_id: str, corpo: Layout):
    """Grava em drones_description/config/layouts/<id>.yaml (cópia local do workspace)."""
    d = _drone_ou_404(drone_id)
    db.salvar_layout(drone_id, d["nome"], _validar(d, corpo))
    return {"salvo": True, "analise": _analise(d, _layout_completo(d))}


@app.post("/api/drones/{drone_id}/layout/pr", status_code=201)
def layout_como_pr(drone_id: str, corpo: LayoutPR):
    """Abre um Pull Request no drones_description com o layout (precisa do GitHub configurado)."""
    if not gh.configurado():
        raise HTTPException(409, "GitHub não configurado no drones_hub (GITHUB_TOKEN e GITHUB_ORG)")
    d = _drone_ou_404(drone_id)
    comps = _validar(d, corpo)
    a = _analise(d, _layout_completo(d, comps))
    regras = "\n".join(f"- {r['status'].upper()}: {r['nome']} ({r['detalhe']})" for r in a["regras"])
    corpo_pr = (f"{corpo.descricao}\n\n## Análise do drones_hub\n- Massa com bateria: {a['massa_com_bateria_g']} g\n"
                f"- CG (mm): {a['inercial']['cg_mm']}\n{regras}\n\n"
                "Depois do merge, o CI regenera URDF e o SDF do drones_simulation.")
    return _gh(gh.abrir_pr_arquivo, f"config/layouts/{drone_id}.yaml", db.texto_layout(d["nome"], comps),
               f"feat(layout): update {drone_id} component layout", corpo_pr, f"layout/{drone_id}")


@app.post("/api/drones/{drone_id}/analise")
def analisar_layout(drone_id: str, corpo: Layout):
    d = _drone_ou_404(drone_id)
    return _analise(d, {k: v.model_dump() for k, v in corpo.componentes.items()})


@app.get("/api/drones/{drone_id}/sim")
def dados_simulador(drone_id: str):
    d = _drone_ou_404(drone_id)
    ine = fisica.inercial(d, _layout_completo(d))
    return {**ine, "sdf_inertial": fisica.sdf_inercial(ine), "motores_mm": fisica.motores(d), "helice_pol": d.get("helice_pol")}


@app.get("/api/drones/{drone_id}/sim/inertial.sdf", response_class=PlainTextResponse)
def sdf(drone_id: str):
    d = _drone_ou_404(drone_id)
    return fisica.sdf_inercial(fisica.inercial(d, _layout_completo(d)))


@app.get("/api/missoes")
def missoes():
    return db.missoes()


@app.get("/api/melhorias")
def listar_melhorias():
    return _gh(gh.listar_melhorias) if gh.configurado() else db.melhorias()


@app.post("/api/melhorias", status_code=201)
def criar_melhoria(m: MelhoriaNova):
    if m.drone != "geral" and db.drone(m.drone) is None:
        raise HTTPException(422, f"drone '{m.drone}' não existe")
    if gh.configurado():
        return _gh(gh.criar_melhoria, m.model_dump())
    lista = db.melhorias()
    nova = {"id": max((x.get("id", 0) for x in lista), default=0) + 1, **m.model_dump()}
    lista.append(nova)
    db.salvar_melhorias(lista)
    return nova


@app.patch("/api/melhorias/{mid}")
def editar_melhoria(mid: int, e: MelhoriaEdicao):
    if gh.configurado():
        return _gh(gh.editar_melhoria, mid, e.model_dump())
    lista = db.melhorias()
    alvo = next((x for x in lista if x.get("id") == mid), None)
    if alvo is None:
        raise HTTPException(404, "melhoria não encontrada")
    alvo.update({k: v for k, v in e.model_dump().items() if v is not None})
    db.salvar_melhorias(lista)
    return alvo


@app.get("/api/modelos")
def listar_modelos():
    base = db.pasta_description()
    return sorted(str(p.relative_to(base)).replace("\\", "/") for p in (base / "meshes").rglob("*.glb"))


app.mount("/meshes", StaticFiles(directory=db.pasta_description() / "meshes", check_dir=False), name="meshes")
app.mount("/static", StaticFiles(directory=RAIZ / "frontend"), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(RAIZ / "frontend" / "index.html")
