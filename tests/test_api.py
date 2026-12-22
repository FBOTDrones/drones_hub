import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

HUB = Path(__file__).resolve().parents[1]
DESC = Path(__import__("os").environ.get("DRONES_DESCRIPTION_DIR", HUB.parent / "drones_description"))


@pytest.fixture()
def cliente(tmp_path, monkeypatch):
    shutil.copytree(DESC / "config", tmp_path / "desc" / "config")
    (tmp_path / "desc" / "meshes").symlink_to(DESC / "meshes")
    shutil.copytree(HUB / "data", tmp_path / "data")
    monkeypatch.setenv("DRONES_DESCRIPTION_DIR", str(tmp_path / "desc"))
    monkeypatch.setenv("FBOT_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    from backend.app import app
    return TestClient(app)


def test_lista_drones(cliente):
    assert [d["id"] for d in cliente.get("/api/drones").json()] == ["x500", "drone2"]


def test_x500_no_limite_e_massa_por_itens(cliente):
    a = cliente.get("/api/drones/x500").json()["analise"]
    assert next(r for r in a["regras"] if r["nome"].startswith("Entre eixos"))["status"] == "aviso"
    assert a["massa_frame_g"] == 610 + 252 + 40 + 52 + 120


def test_pendencias_listam_estimados(cliente):
    p = cliente.get("/api/drones/drone2").json()["analise"]["pendencias"]
    itens = {x["item"] for x in p}
    assert "entre eixos do frame" in itens and "LiPo 6S" in itens
    assert not any(x["item"] == "Livox Mid-360" for x in p)   # dado de fabricante não é pendência


def test_cg_simetrico(cliente):
    d = cliente.get("/api/drones/x500").json()
    zero = {k: {"pos": [0, 0, 0], "rot": [0, 0, 0]} for k in d["layout"]}
    cg = cliente.post("/api/drones/x500/analise", json={"componentes": zero}).json()["inercial"]["cg_mm"]
    assert abs(cg[0]) < 1e-6 and abs(cg[1]) < 1e-6


def test_inercia_e_sdf(cliente):
    s = cliente.get("/api/drones/x500/sim").json()
    assert s["inercia_kg_m2"]["izz"] > s["inercia_kg_m2"]["ixx"] > 0
    assert "<mass>" in s["sdf_inertial"]


def test_salvar_layout_no_description(cliente, tmp_path):
    lay = cliente.get("/api/drones/x500/layout").json()
    lay["jetson"]["pos"] = [5, 5, 78]
    assert cliente.put("/api/drones/x500/layout", json={"componentes": lay}).status_code == 200
    assert "jetson:" in (tmp_path / "desc/config/layouts/x500.yaml").read_text()
    assert cliente.get("/api/drones/x500/layout").json()["jetson"]["pos"] == [5, 5, 78]


def test_layout_rejeita_desconhecido(cliente):
    r = cliente.put("/api/drones/x500/layout", json={"componentes": {"foguete": {"pos": [0, 0, 0]}}})
    assert r.status_code == 422


def test_pr_sem_github_da_409(cliente):
    lay = cliente.get("/api/drones/x500/layout").json()
    assert cliente.post("/api/drones/x500/layout/pr", json={"componentes": lay}).status_code == 409


def test_melhorias_locais(cliente):
    n = len(cliente.get("/api/melhorias").json())
    nova = cliente.post("/api/melhorias", json={"drone": "drone2", "titulo": "Testar protetor"}).json()
    assert nova["id"] == n + 1
    assert cliente.patch(f"/api/melhorias/{nova['id']}", json={"status": "feito"}).json()["status"] == "feito"
    assert cliente.post("/api/melhorias", json={"drone": "zz", "titulo": "abc"}).status_code == 422


def test_github_issues_e_pr(cliente, monkeypatch):
    """Simula a API do GitHub: melhorias viram issues e o layout vira PR."""
    from backend import github as gh
    monkeypatch.setenv("GITHUB_TOKEN", "x")
    monkeypatch.setenv("GITHUB_ORG", "FBOTDrones")
    chamadas = []
    issue = {"number": 7, "title": "Medir protetor", "state": "open", "html_url": "https://github.com/i/7",
             "labels": [{"name": "melhoria"}, {"name": "drone:drone2"}, {"name": "prioridade:alta"}], "assignee": None}

    def falso(metodo, caminho, corpo=None):
        chamadas.append((metodo, caminho, corpo))
        if caminho.endswith("/issues?labels=melhoria&state=all&per_page=100"):
            return [issue]
        if metodo == "POST" and caminho.endswith("/issues"):
            return {**issue, "title": corpo["title"]}
        if caminho.endswith("/issues/7"):
            return {**issue, "state": "closed"} if metodo == "PATCH" else issue
        if caminho.endswith("drones_description"):
            return {"default_branch": "main"}
        if "/git/ref/heads/" in caminho:
            return {"object": {"sha": "abc"}}
        if "/contents/" in caminho and metodo == "GET":
            return {"sha": "def"}
        if caminho.endswith("/pulls"):
            return {"number": 3, "html_url": "https://github.com/p/3"}
        return {}

    monkeypatch.setattr(gh, "_req", falso)
    assert cliente.get("/api/config").json()["github"] is True
    m = cliente.get("/api/melhorias").json()[0]
    assert m == {"id": 7, "drone": "drone2", "titulo": "Medir protetor", "prioridade": "alta", "status": "aberto",
                 "responsavel": "", "url": "https://github.com/i/7"}
    assert cliente.patch("/api/melhorias/7", json={"status": "feito"}).json()["status"] == "feito"
    patch = next(c for c in chamadas if c[0] == "PATCH")
    assert patch[2]["state"] == "closed"
    lay = cliente.get("/api/drones/x500/layout").json()
    pr = cliente.post("/api/drones/x500/layout/pr", json={"componentes": lay, "descricao": "teste"}).json()
    assert pr["url"] == "https://github.com/p/3"
    put = next(c for c in chamadas if c[0] == "PUT")
    assert put[1].endswith("/contents/config/layouts/x500.yaml") and put[2]["sha"] == "def"


def test_modelos_e_front(cliente):
    modelos = cliente.get("/api/modelos").json()
    frame = next(d for d in cliente.get("/api/drones").json() if d["id"] == "x500")["frame"]["modelo"]
    assert frame in modelos
    assert cliente.get("/").status_code == 200


def test_cache_dos_arquivos(cliente):
    assert "s-maxage" in cliente.get("/static/js/app.js").headers["cache-control"]
    assert cliente.get("/").headers["cache-control"] == "no-cache"
