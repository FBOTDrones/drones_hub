"""Login com GitHub, liberado só para membros da organização (FBOTDrones).

Fluxo:
  1. /api/auth/entrar manda a pessoa para o GitHub (OAuth App, sem escopo: só identidade).
  2. /api/auth/retorno troca o código pelo login da pessoa e confere, com o token do
     servidor (GITHUB_TOKEN), se ela é membro da organização.
  3. A sessão fica num cookie assinado (HMAC-SHA256), HttpOnly. A filiação é conferida
     de novo a cada RECHECAR_S segundos: quem sai da organização perde o acesso logo.

Ativo só quando GITHUB_OAUTH_CLIENT_ID está definido. Sem ele (PC do NAUTEC), o hub
continua aberto como antes.

Variáveis:
  GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET  do OAuth App da organização
  SESSION_SECRET   texto aleatório longo (assina o cookie)
  SITE_URL         ex.: https://fbot-drones.vercel.app (para montar o callback)
  GITHUB_TOKEN, GITHUB_ORG  já usados pelo resto do hub; o token precisa ler membros da org
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

from fastapi import HTTPException, Request, Response

COOKIE = "fbot_sessao"
COOKIE_ESTADO = "fbot_estado"
DURACAO_S = 14 * 24 * 3600
RECHECAR_S = 10 * 60


def ativo() -> bool:
    return bool(os.environ.get("GITHUB_OAUTH_CLIENT_ID"))


def _segredo() -> bytes:
    s = os.environ.get("SESSION_SECRET", "")
    if len(s) < 32:
        raise HTTPException(500, "SESSION_SECRET ausente ou curto (mínimo 32 caracteres)")
    return s.encode()


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def assinar(dados: dict) -> str:
    corpo = _b64(json.dumps(dados, separators=(",", ":")).encode())
    return corpo + "." + _b64(hmac.new(_segredo(), corpo.encode(), hashlib.sha256).digest())


def ler(valor: str | None) -> dict | None:
    if not valor or "." not in valor:
        return None
    corpo, sig = valor.rsplit(".", 1)
    esperado = _b64(hmac.new(_segredo(), corpo.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, esperado):
        return None
    try:
        dados = json.loads(_unb64(corpo))
    except ValueError:
        return None
    return dados if dados.get("exp", 0) > time.time() else None


def _seguro(req: Request) -> bool:
    return (req.headers.get("x-forwarded-proto") or req.url.scheme) == "https"


def gravar_sessao(resp: Response, req: Request, dados: dict) -> None:
    resp.set_cookie(COOKIE, assinar(dados), max_age=DURACAO_S, httponly=True,
                    secure=_seguro(req), samesite="lax", path="/")


def base_url(req: Request) -> str:
    if os.environ.get("SITE_URL"):
        return os.environ["SITE_URL"].rstrip("/")
    proto = req.headers.get("x-forwarded-proto") or req.url.scheme
    host = req.headers.get("x-forwarded-host") or req.headers.get("host") or req.url.netloc
    return f"{proto}://{host}"


# ---------------- chamadas ao GitHub (substituídas nos testes) ----------------

def _http(url: str, *, dados: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    cab = {"Accept": "application/json", "User-Agent": "drones_hub"}
    if token:
        cab["Authorization"] = f"Bearer {token}"
    corpo = urllib.parse.urlencode(dados).encode() if dados is not None else None
    req = urllib.request.Request(url, data=corpo, headers=cab, method="POST" if corpo else "GET")
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            txt = r.read().decode()
            return r.status, (json.loads(txt) if txt else {})
    except urllib.error.HTTPError as e:
        return e.code, {}
    except urllib.error.URLError as e:
        raise HTTPException(502, f"Sem conexão com o GitHub: {e.reason}") from e


def trocar_codigo(codigo: str, redirect_uri: str) -> str:
    st, r = _http("https://github.com/login/oauth/access_token", dados={
        "client_id": os.environ["GITHUB_OAUTH_CLIENT_ID"],
        "client_secret": os.environ.get("GITHUB_OAUTH_CLIENT_SECRET", ""),
        "code": codigo, "redirect_uri": redirect_uri})
    if st != 200 or "access_token" not in r:
        raise HTTPException(401, "O GitHub recusou o login. Tente entrar de novo.")
    return r["access_token"]


def usuario(token_pessoa: str) -> dict:
    st, r = _http("https://api.github.com/user", token=token_pessoa)
    if st != 200 or "login" not in r:
        raise HTTPException(401, "Não foi possível ler a conta do GitHub.")
    return {"login": r["login"], "nome": r.get("name") or r["login"], "avatar": r.get("avatar_url", "")}


def eh_membro(login: str) -> bool:
    """204 = membro. Usa o token do servidor, que vê membros privados da org."""
    org, token = os.environ.get("GITHUB_ORG", ""), os.environ.get("GITHUB_TOKEN", "")
    if not org or not token:
        raise HTTPException(500, "GITHUB_ORG e GITHUB_TOKEN são necessários para conferir a equipe")
    st, _ = _http(f"https://api.github.com/orgs/{org}/members/{urllib.parse.quote(login)}", token=token)
    return st == 204


# ---------------- dependências das rotas ----------------

def sessao(req: Request) -> dict | None:
    return ler(req.cookies.get(COOKIE)) if ativo() else None


def membro(req: Request, resp: Response) -> dict | None:
    """Exige membro da org quando o login está ativo. Sem login ativo (uso local), libera."""
    if not ativo():
        return None
    s = sessao(req)
    if s is None:
        raise HTTPException(401, "Entre com o GitHub para continuar.")
    if time.time() - s.get("chk", 0) > RECHECAR_S:
        if not eh_membro(s["login"]):
            resp.delete_cookie(COOKIE, path="/")
            raise HTTPException(403, f"{s['login']} não faz mais parte da organização.")
        s["chk"] = int(time.time())
        gravar_sessao(resp, req, s)
    return s


def novo_estado() -> str:
    return secrets.token_urlsafe(24)
