"""Leitura e escrita de dados.

- Dados mecânicos (drones, layouts, malhas) vêm do repositório drones_description,
  que no workspace fica ao lado deste: drones_ws/src/drones_description.
  Outro caminho: variável DRONES_DESCRIPTION_DIR.
- Missões e o backlog local (usado quando o GitHub não está configurado) ficam em data/
  deste repositório (ou em FBOT_DATA_DIR).
"""
from __future__ import annotations

import os
import threading
from datetime import date
from pathlib import Path
from typing import Any

import yaml

RAIZ = Path(__file__).resolve().parents[1]
_trava = threading.Lock()


def pasta_description() -> Path:
    """Ordem: DRONES_DESCRIPTION_DIR, cópia baixada no build da Vercel (_descricao), repo irmão."""
    if os.environ.get("DRONES_DESCRIPTION_DIR"):
        return Path(os.environ["DRONES_DESCRIPTION_DIR"]).resolve()
    baixada = RAIZ / "_descricao"
    return (baixada if baixada.is_dir() else RAIZ.parent / "drones_description").resolve()


def pasta_dados() -> Path:
    return Path(os.environ.get("FBOT_DATA_DIR", RAIZ / "data")).resolve()


def _ler(caminho: Path) -> Any:
    return yaml.safe_load(caminho.read_text(encoding="utf-8")) if caminho.exists() else None


def _escrever(caminho: Path, texto: str) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    with _trava:
        tmp = caminho.with_suffix(caminho.suffix + ".tmp")
        tmp.write_text(texto, encoding="utf-8")
        os.replace(tmp, caminho)


def drones() -> list[dict]:
    return (_ler(pasta_description() / "config" / "drones.yaml") or {}).get("drones", [])


def drone(drone_id: str) -> dict | None:
    return next((d for d in drones() if d["id"] == drone_id), None)


def layout(drone_id: str) -> dict:
    return (_ler(pasta_description() / "config" / "layouts" / f"{drone_id}.yaml") or {}).get("componentes", {}) or {}


def texto_layout(nome: str, comps: dict) -> str:
    linhas = [f"# Layout do {nome}. Posição [x, y, z] em mm e rotação [rx, ry, rz] em graus.",
              f"# Salvo pelo planejador 3D (drones_hub) em {date.today().isoformat()}.", "componentes:"]
    largura = max((len(k) for k in comps), default=0) + 1
    for k, v in comps.items():
        fmt = lambda xs: "[" + ", ".join(f"{x:g}" for x in xs) + "]"  # noqa: E731
        linhas.append(f"  {(k + ':').ljust(largura)} {{pos: {fmt(v['pos'])}, rot: {fmt(v['rot'])}}}")
    return "\n".join(linhas) + "\n"


def salvar_layout(drone_id: str, nome: str, comps: dict) -> str:
    texto = texto_layout(nome, comps)
    _escrever(pasta_description() / "config" / "layouts" / f"{drone_id}.yaml", texto)
    return texto


def missoes() -> dict:
    return _ler(pasta_dados() / "missoes.yaml") or {}


def equipe() -> dict:
    return _ler(pasta_dados() / "equipe.yaml") or {}


def melhorias() -> list[dict]:
    return (_ler(pasta_dados() / "melhorias.yaml") or {}).get("melhorias", []) or []


def salvar_melhorias(lista: list[dict]) -> None:
    cab = ("# Backlog local (usado quando o GitHub não está configurado no drones_hub).\n"
           "# status: aberto | andamento | feito    drone: x500 | drone2 | geral    prioridade: alta | media | baixa\n")
    _escrever(pasta_dados() / "melhorias.yaml",
              cab + yaml.safe_dump({"melhorias": lista}, allow_unicode=True, sort_keys=False, width=200))
