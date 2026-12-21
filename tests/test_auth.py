"""Login com GitHub e modo publicado (somente leitura), com o GitHub simulado."""
import shutil
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

HUB = Path(__file__).resolve().parents[1]
DESC = Path(__import__("os").environ.get("DRONES_DESCRIPTION_DIR", HUB.parent / "drones_description"))
MEMBROS = {"edurubira2"}


@pytest.fixture()
def cliente(tmp_path, monkeypatch):
    shutil.copytree(DESC / "config", tmp_path / "desc" / "config")
    (tmp_path / "desc" / "meshes").symlink_to(DESC / "meshes")
    shutil.copytree(HUB / "data", tmp_path / "data")
    for k, v in {"DRONES_DESCRIPTION_DIR": str(tmp_path / "desc"), "FBOT_DATA_DIR": str(tmp_path / "data"),
                 "GITHUB_OAUTH_CLIENT_ID": "cid", "GITHUB_OAUTH_CLIENT_SECRET": "csec",
                 "SESSION_SECRET": "x" * 40, "GITHUB_ORG": "FBOTDrones", "SITE_URL": "https://teste.example",
                 "HUB_SOMENTE_LEITURA": "1"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    from backend import auth

    def http_falso(url, *, dados=None, token=None):
        if url.endswith("/login/oauth/access_token"):
            return (200, {"access_token": "tok-" + dados["code"]}) if dados["code"] != "ruim" else (200, {"error": "bad"})
        if url.endswith("/user"):
            return 200, {"login": token.removeprefix("tok-"), "name": "Pessoa", "avatar_url": "https://a/x.png?v=4"}
        if "/members/" in url:
            return (204, {}) if url.rsplit("/", 1)[1].lower() in MEMBROS else (404, {})
        raise AssertionError(url)

    monkeypatch.setattr(auth, "_http", http_falso)
    monkeypatch.setattr(auth, "eh_membro", lambda login: login.lower() in MEMBROS)
    from backend.app import app
    return TestClient(app)


def entrar(c, login):
    r = c.get("/api/auth/entrar", params={"volta": "#/melhorias"}, follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"].startswith("https://github.com/login/oauth/authorize")
    estado = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    assert parse_qs(urlparse(r.headers["location"]).query)["redirect_uri"] == ["https://teste.example/api/auth/retorno"]
    return c.get("/api/auth/retorno", params={"code": login, "state": estado}, follow_redirects=False)


def test_publico_sem_login(cliente):
    assert cliente.get("/api/drones").status_code == 200
    assert cliente.get("/api/missoes").status_code == 200
    assert cliente.get("/api/equipe").json()["areas"]
    cfg = cliente.get("/api/config").json()
    assert cfg["login"] is True and cfg["somente_leitura"] is True
    assert cliente.get("/api/eu").json()["usuario"] is None


def test_privado_exige_login(cliente):
    assert cliente.get("/api/melhorias").status_code == 401
    assert cliente.get("/api/drones/x500/sim").status_code == 401
    assert cliente.put("/api/drones/x500/layout", json={"componentes": {}}).status_code == 401


def test_membro_entra_e_volta_para_a_pagina(cliente):
    r = entrar(cliente, "EduRubira2")
    assert r.status_code == 302 and r.headers["location"] == "/#/melhorias"
    assert cliente.get("/api/eu").json()["usuario"]["login"] == "EduRubira2"
    assert cliente.get("/api/drones/x500/sim").status_code == 200


def test_quem_nao_e_membro_nao_entra(cliente):
    r = entrar(cliente, "estranho")
    assert r.headers["location"] == "/#/sem-acesso"
    assert cliente.get("/api/eu").json()["usuario"] is None
    assert cliente.get("/api/melhorias").status_code == 401


def test_estado_falso_e_recusado(cliente):
    cliente.get("/api/auth/entrar", follow_redirects=False)
    assert cliente.get("/api/auth/retorno", params={"code": "EduRubira2", "state": "outro"}).status_code == 400


def test_cookie_adulterado_nao_vale(cliente):
    entrar(cliente, "EduRubira2")
    valor = cliente.cookies.get("fbot_sessao")
    cliente.cookies.set("fbot_sessao", valor[:-3] + "AAA")
    assert cliente.get("/api/eu").json()["usuario"] is None


def test_quem_sai_da_org_perde_acesso(cliente, monkeypatch):
    from backend import auth
    entrar(cliente, "EduRubira2")
    monkeypatch.setattr(auth, "RECHECAR_S", -1)          # força a reconferência
    MEMBROS.discard("edurubira2")
    try:
        assert cliente.get("/api/drones/x500/sim").status_code == 403
    finally:
        MEMBROS.add("edurubira2")


def test_publicado_nao_grava_no_disco(cliente):
    entrar(cliente, "EduRubira2")
    r = cliente.put("/api/drones/x500/layout", json={"componentes": {}})
    assert r.status_code == 409 and "Pull Request" in r.json()["detail"]
    assert cliente.post("/api/melhorias", json={"drone": "x500", "titulo": "teste"}).status_code == 409


def test_sair_apaga_a_sessao(cliente):
    entrar(cliente, "EduRubira2")
    assert cliente.post("/api/auth/sair").status_code == 204
    assert cliente.get("/api/eu").json()["usuario"] is None


def test_assinatura_expira():
    import os
    os.environ["SESSION_SECRET"] = "y" * 40
    from backend import auth
    assert auth.ler(auth.assinar({"login": "a", "exp": time.time() - 1})) is None
    assert auth.ler(auth.assinar({"login": "a", "exp": time.time() + 60}))["login"] == "a"
