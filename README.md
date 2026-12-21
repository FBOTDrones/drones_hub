# drones_hub

Site interno da equipe de drones: ficha de cada drone (com a origem de cada medida),
missões, backlog e **planejador 3D com snap** para posicionar a eletrônica no frame com massa,
CG, colisões e regras da FRL ao vivo.

```
drones_hub/
├── backend/        # FastAPI
│   ├── app.py          # rotas (/docs)
│   ├── armazenamento.py# lê o drones_description (irmão no workspace) e data/
│   └── github.py       # Issues = backlog; layout salvo como Pull Request
├── frontend/       # HTML + three.js, sem build, funciona offline
├── data/           # missoes.yaml (fases da FRL) e backlog local (fallback)
└── tests/
```

## Rodar

Os repositórios ficam lado a lado (é o que o `drones_ws` faz em `src/`):

```
pasta/
├── drones_description/
└── drones_hub/
```

- **Windows:** clique duas vezes em `iniciar.bat`.
- **Linux/macOS:** `./iniciar.sh`.
- **No workspace:** `drones_ws/scripts/run_hub.sh`.

Depois abra http://localhost:8000 (API: http://localhost:8000/docs).

## Integração com o GitHub

Copie `.env.exemplo` para `.env` e coloque um token fine-grained da org `FBOTDrones`. Com isso:

- **Melhorias = Issues** do `drones_ws` com a label `melhoria` (+ `drone:<id>`,
  `prioridade:<nível>`, `em andamento`). Criar e editar no site cria e edita a issue.
- **"Abrir PR no GitHub"** no planejador: cria um branch `layout/<drone>-<data>`, grava o
  `config/layouts/<drone>.yaml` no `drones_description` e abre o Pull Request com a análise
  (massa, CG, regras) no corpo. Depois do merge, o CI regenera URDF e SDF.

Sem token, tudo funciona com arquivos locais (o layout é gravado na cópia local do
`drones_description`; aí é só commitar).

## Planejador 3D: snap

| Snap | O que faz |
|---|---|
| Grade | 1, 5 ou 10 mm no arrasto |
| Giro | 15°, 45° ou 90° |
| Superfícies | encosta a peça (até 12 mm de distância) no topo da placa, na gaiola, nos trilhos ou no topo/fundo de outra peça. As superfícies do frame estão em `frame.superficies` no `drones.yaml` |
| Eixo central | puxa x ou y para 0 quando a peça está a menos de 8 mm |

`T` move, `R` gira, `Esc` solta, `Ctrl+S` salva.

## Site publicado (Vercel)

O mesmo código roda em dois lugares:

| | PC do NAUTEC | Vercel |
|---|---|---|
| Acesso | rede do lab / Tailscale, sem login | internet, página inicial pública, resto com login do GitHub |
| Dados | `../drones_description` no disco | cópia do `drones_description@main` baixada no build |
| Salvar layout | grava o YAML | abre Pull Request no `drones_description` |
| Melhorias | Issues (ou `data/melhorias.yaml`) | Issues do `drones_ws` |

Só entra quem é membro da organização FBOTDrones. A filiação é conferida de novo a cada
10 minutos, então quem sai da organização perde o acesso logo.

Públicos: início (drones em 3D, fases, regras, equipe) e páginas das fases.
Pedem login: ficha do drone, planejador 3D, melhorias e os dados para o simulador.

### Configurar uma vez

1. **OAuth App** em `github.com/organizations/FBOTDrones/settings/applications` → *New OAuth App*:
   Homepage `https://<projeto>.vercel.app`, callback `https://<projeto>.vercel.app/api/auth/retorno`.
   Copie o Client ID e gere um Client secret.
2. **Token do servidor** (fine-grained, dono FBOTDrones): Contents e Pull requests (read/write) no
   `drones_description`, Issues (read/write) no `drones_ws`, e na organização **Members: read**.
3. **Vercel** → *Add New Project* → importe `FBOTDrones/drones_hub` (o preset FastAPI é detectado).
   Variáveis: `GITHUB_TOKEN`, `GITHUB_ORG=FBOTDrones`, `GITHUB_OAUTH_CLIENT_ID`,
   `GITHUB_OAUTH_CLIENT_SECRET`, `SESSION_SECRET`, `SITE_URL`.
4. **Deploy hook**: Vercel → Settings → Git → Deploy Hooks (branch `main`). Guarde a URL como
   secret `VERCEL_DEPLOY_HOOK` no `drones_description`. Cada push na main dele atualiza o site.

Push na `main` do `drones_hub` publica sozinho (integração Git da Vercel).
