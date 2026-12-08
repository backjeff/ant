# Formicarium

Simulação biológica e evolutiva offline (**PWA**) de um formigueiro digital em **TypeScript + Vite + Canvas 2D**, sem dependências de runtime.

Cada formiga age de forma autônoma recebendo **apenas estímulos locais** (3 pontos de antena em 5 canais químicos, microclima físico local de umidade/temperatura/luz, tato de terreno/rocha/terra/sementes/água/cria/intruso, contato antenal imediato e propriocepção interna) — sem coordenadas globais, GPS ou rótulos fixos de câmara.

## Recursos (v0.7 — *Messor barbarus*, Microclima & Recrutamento Real)

* **Isolamento sensorial estrito:** contrato `SensorInput -> AntBrain -> AntAction` validado por testes automatizados.
* **Formicário Labirinto *Messor barbarus* (sem salas fixas):** 7 câmaras pré-esculpidas conectadas a uma Arena Externa iluminada, com **3 campos físicos** (umidade relativa, temperatura `20–32°C` e luz). A **Rainha móvel** escolhe sozinha a câmara escura e úmida, operárias separam **ovos/larvas** (úmido) de **pupas** (quente), estocam sementes em **celeiros secos** (evacuando grãos úmidos antes de mofarem), bebem água e fazem **necroforese** levando cascas e detritos para a Arena Externa clara.
* **Reserva inativa, batedoras e recrutamento antenal:** ~60% das operárias descansam no escuro economizando água/energia enquanto apenas ~14% de **batedoras** patrulham a Arena Externa (com tigmotaxia nas bordas e varredura estilo Lévy); ao encontrar sementes, elas acordam em cascata a reserva no vestíbulo via encontros antenais (modelo de Deborah Gordon).
* **Estigmergia em 5 canais químicos (`double-buffer`):** `HOME`, `FOOD`, `DIG`, `BROOD` e `ALARM`.
* **Terreno escavável e arquitetura emergente:** terra estratificada com compactação, rocha impenetrável, túneis orgânicos, transporte de terra e pilhas de detritos.
* **Ciclo de vida, castas e defesa:** Rainha, ovos → larvas → pupas → adultas, operárias polimórficas (forrageadoras, escavadoras, nutrizes, faxineiras) e soldados/majors que sobem o gradiente de `ALARM` para abater besouros intrusos.
* **Cérebro Neural & Neuroevolução offline:** MLP local `24 → 14 → 8` (470 pesos em `Float32Array`), algoritmo genético por colônia em *Web Worker*, gráfico de *fitness* ao vivo e exportação/importação de genomas em JSON.
* **Performance & PWA Mobile:** arquitetura com **2 Web Workers dedicados** (`simWorker.ts` até `25×` com *Transferable buffers* + `evoWorker.ts`), **Service Worker** offline-first, `manifest.webmanifest` instalável na tela inicial e deploy automático no **GitHub Pages** (`https://backjeff.github.io/ant/`).

## Arquitetura

```text
src/
├── sim/
│   ├── types.ts                      # Contratos rígidos: SensorInput, AntAction, AntBrain
│   ├── rng.ts                        # PRNG determinístico (Mulberry32)
│   ├── grid.ts                       # Terreno, terra escavável, detritos e 5 canais de feromônio
│   ├── spatialHash.ts                # Grade espacial O(1) para contato físico / trofalaxia
│   ├── snapshot.ts                   # Empacotamento Transferable de snapshots para Web Worker
│   ├── simWorker.ts                  # Web Worker dedicado da simulação principal (até 25×)
│   ├── world.ts                      # Motor headless (Rainha, cria, castas, intrusos, cenários)
│   ├── brain/
│   │   ├── biologicalBrain.ts        # Cérebro biológico (Braitenberg + FSM + castas + escavação)
│   │   └── neuralBrain.ts            # Cérebro Neural MLP 24→14→8 + JSON + crossover/mutação
│   └── evolution/
│       ├── neuroevolution.ts         # Algoritmo genético por colônia (fitness coletivo)
│       └── evoWorker.ts              # Web Worker dedicado de neuroevolução em segundo plano
├── render/
│   └── canvasRenderer.ts             # Renderizador HiDPI Canvas 2D (snapshots + overlay sensorial)
├── ui/
│   ├── inspector.ts                  # Inspetor sensorial individual em tempo real
│   └── evolutionPanel.ts             # Gráfico SVG de evolução do fitness
├── styles/
│   └── main.css                      # Estilização Vanilla CSS responsiva / touch-first
└── main.ts                           # Orquestração dos 2 Workers, PWA e interface
```

## Como rodar localmente

```bash
npm install
npm run dev
```

## Testes e build

```bash
npm test       # Executa toda a suíte Vitest (isolamento, determinismo, escavação, cria, defesa, neuroevolução e snapshots)
npm run build  # Verifica tipos (tsc) e gera o bundle PWA + Workers em dist/
```

## Publicar no GitHub Pages

O workflow `.github/workflows/deploy-pages.yml` já testa, compila e publica automaticamente a cada push na `main`. Basta ativar em **Settings → Pages → Source: GitHub Actions** no repositório para abrir e instalar o PWA diretamente no smartphone.

Veja o histórico de entregas em [ROADMAP.md](./ROADMAP.md).
