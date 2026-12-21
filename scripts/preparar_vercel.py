"""Build da Vercel: baixa o drones_description (main) para _descricao/.

O site publicado lê drones, layouts, malhas 3D e a física (fisica.py) dessa cópia.
Quando o drones_description muda na main, o CI dele chama o deploy hook da Vercel
e este script roda de novo, então o site sempre mostra o que está na main.

Variáveis (configuradas no projeto da Vercel):
  GITHUB_TOKEN   lê o repositório (precisa de Contents: read no drones_description)
  GITHUB_ORG     ex.: FBOTDrones
  GITHUB_DESCRIPTION_REPO  padrão: drones_description
  DESCRIPTION_REF          padrão: main
"""
from __future__ import annotations

import io
import os
import shutil
import sys
import tarfile
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
DESTINO = RAIZ / "_descricao"
MANTER = ("config/", "drones_description/", "meshes/")


def main() -> int:
    org = os.environ.get("GITHUB_ORG", "FBOTDrones")
    repo = os.environ.get("GITHUB_DESCRIPTION_REPO", "drones_description")
    ref = os.environ.get("DESCRIPTION_REF", "main")
    token = os.environ.get("GITHUB_TOKEN", "")
    req = urllib.request.Request(f"https://api.github.com/repos/{org}/{repo}/tarball/{ref}",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "drones_hub-build",
                                          **({"Authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        dados = r.read()
    shutil.rmtree(DESTINO, ignore_errors=True)
    n = 0
    with tarfile.open(fileobj=io.BytesIO(dados), mode="r:gz") as tar:
        for m in tar.getmembers():
            partes = m.name.split("/", 1)          # tira a pasta "<org>-<repo>-<sha>/"
            if len(partes) < 2 or not m.isfile() or not partes[1].startswith(MANTER) or ".." in partes[1]:
                continue
            alvo = DESTINO / partes[1]
            alvo.parent.mkdir(parents=True, exist_ok=True)
            alvo.write_bytes(tar.extractfile(m).read())
            n += 1
    if not (DESTINO / "config" / "drones.yaml").exists():
        print("ERRO: drones.yaml não veio no download", file=sys.stderr)
        return 1
    print(f"drones_description@{ref}: {n} arquivos em {DESTINO.relative_to(RAIZ)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
