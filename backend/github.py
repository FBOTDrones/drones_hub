"""Integração com o GitHub da equipe (REST API v3, só biblioteca padrão).

Ative com variáveis de ambiente (ou um arquivo .env carregado pelo iniciar):
  GITHUB_TOKEN          token fine-grained: Issues (read/write), Contents (read/write),
                        Pull requests (read/write) nos repositórios da org
  GITHUB_ORG            ex.: FBOTDrones
  GITHUB_BACKLOG_REPO   repositório das issues de melhoria (padrão: drones_ws)
  GITHUB_DESCRIPTION_REPO  repositório do layout (padrão: drones_description)

Sem GITHUB_TOKEN o hub funciona só com os arquivos locais.

Convenção das issues de melhoria:
  labels  "melhoria", "drone:<id>", "prioridade:<alta|media|baixa>", "em andamento"
  status  aberta = aberto | aberta + "em andamento" = andamento | fechada = feito
"""
from __future__ import annotations

import base64
import json
import os
import time
import urllib.error
import urllib.request

API = "https://api.github.com"


class ErroGitHub(RuntimeError):
    pass


def configurado() -> bool:
    return bool(os.environ.get("GITHUB_TOKEN") and os.environ.get("GITHUB_ORG"))


def org() -> str:
    return os.environ.get("GITHUB_ORG", "")


def repo_backlog() -> str:
    return os.environ.get("GITHUB_BACKLOG_REPO", "drones_ws")


def repo_description() -> str:
    return os.environ.get("GITHUB_DESCRIPTION_REPO", "drones_description")


def _req(metodo: str, caminho: str, corpo: dict | None = None):
    req = urllib.request.Request(
        API + caminho, method=metodo,
        data=json.dumps(corpo).encode() if corpo is not None else None,
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
                 "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
                 "User-Agent": "drones_hub"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            txt = r.read().decode()
            return json.loads(txt) if txt else None
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode()).get("message", "")
        except Exception:  # noqa: BLE001
            msg = ""
        raise ErroGitHub(f"GitHub {e.code}: {msg or e.reason}") from e
    except urllib.error.URLError as e:
        raise ErroGitHub(f"Sem conexão com o GitHub: {e.reason}") from e


# ---------------- melhorias = issues ----------------

def _issue_para_melhoria(i: dict) -> dict:
    labels = [l["name"] for l in i.get("labels", [])]
    drone = next((l.split(":", 1)[1] for l in labels if l.startswith("drone:")), "geral")
    prio = next((l.split(":", 1)[1] for l in labels if l.startswith("prioridade:")), "media")
    status = "feito" if i["state"] == "closed" else "andamento" if "em andamento" in labels else "aberto"
    return {"id": i["number"], "drone": drone, "titulo": i["title"], "prioridade": prio, "status": status,
            "responsavel": (i.get("assignee") or {}).get("login", ""), "url": i["html_url"]}


def listar_melhorias() -> list[dict]:
    itens = _req("GET", f"/repos/{org()}/{repo_backlog()}/issues?labels=melhoria&state=all&per_page=100") or []
    return [_issue_para_melhoria(i) for i in itens if "pull_request" not in i]


def _labels(drone: str, prioridade: str, status: str) -> list[str]:
    ls = ["melhoria", f"drone:{drone}", f"prioridade:{prioridade}"]
    return ls + (["em andamento"] if status == "andamento" else [])


def criar_melhoria(m: dict, assinatura: str = "") -> dict:
    corpo = {"title": m["titulo"], "labels": _labels(m["drone"], m["prioridade"], m["status"]),
             "body": "Criada pelo drones_hub." + assinatura}
    if m.get("responsavel"):
        corpo["assignees"] = [m["responsavel"]]
    return _issue_para_melhoria(_req("POST", f"/repos/{org()}/{repo_backlog()}/issues", corpo))


def editar_melhoria(numero: int, mudancas: dict) -> dict:
    atual = _issue_para_melhoria(_req("GET", f"/repos/{org()}/{repo_backlog()}/issues/{numero}"))
    novo = {**atual, **{k: v for k, v in mudancas.items() if v is not None}}
    corpo = {"title": novo["titulo"], "labels": _labels(novo["drone"], novo["prioridade"], novo["status"]),
             "state": "closed" if novo["status"] == "feito" else "open"}
    if "responsavel" in mudancas and mudancas["responsavel"] is not None:
        corpo["assignees"] = [mudancas["responsavel"]] if mudancas["responsavel"] else []
    return _issue_para_melhoria(_req("PATCH", f"/repos/{org()}/{repo_backlog()}/issues/{numero}", corpo))


# ---------------- layout = pull request ----------------

def abrir_pr_arquivo(caminho: str, conteudo: str, titulo: str, corpo: str, prefixo_branch: str) -> dict:
    """Cria branch a partir da padrão, grava o arquivo e abre PR. Retorna {numero, url, branch}."""
    repo = f"/repos/{org()}/{repo_description()}"
    padrao = _req("GET", repo)["default_branch"]
    sha_base = _req("GET", f"{repo}/git/ref/heads/{padrao}")["object"]["sha"]
    branch = f"{prefixo_branch}-{time.strftime('%Y%m%d-%H%M%S')}"
    _req("POST", f"{repo}/git/refs", {"ref": f"refs/heads/{branch}", "sha": sha_base})
    try:
        sha_arq = _req("GET", f"{repo}/contents/{caminho}?ref={branch}")["sha"]
    except ErroGitHub:
        sha_arq = None
    corpo_put = {"message": titulo, "branch": branch, "content": base64.b64encode(conteudo.encode()).decode()}
    if sha_arq:
        corpo_put["sha"] = sha_arq
    _req("PUT", f"{repo}/contents/{caminho}", corpo_put)
    pr = _req("POST", f"{repo}/pulls", {"title": titulo, "head": branch, "base": padrao, "body": corpo})
    return {"numero": pr["number"], "url": pr["html_url"], "branch": branch}
