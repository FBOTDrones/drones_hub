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
