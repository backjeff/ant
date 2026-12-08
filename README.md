# Formicarium

Simulação biológica offline de um formigueiro digital em **TypeScript + Vite + Canvas 2D**, sem dependências de runtime.

Cada formiga age de forma autônoma recebendo **apenas estímulos locais** (3 pontos de antena, piso sob o corpo, contato antenal imediato e propriocepção interna) — sem coordenadas globais, GPS ou acesso ao estado do mundo.

## Arquitetura

```text
src/
├── sim/
│   ├── types.ts                  # Contratos rígidos: SensorInput, AntAction, AntBrain
│   ├── rng.ts                    # PRNG determinístico (Mulberry32)
│   ├── grid.ts                   # Terreno, comida e 3 canais de feromônio (HOME, FOOD, ALARM) em double-buffer
│   ├── spatialHash.ts            # Grade espacial O(1) para contato físico / trofalaxia
│   ├── brain/
│   │   └── biologicalBrain.ts    # Cérebro biológico (antenas Braitenberg + FSM + limiares individuais)
│   ├── world.ts                  # Motor headless de simulação e cenários prontos
│   └── world.test.ts             # Testes automatizados (Vitest)
├── render/
│   └── canvasRenderer.ts         # Renderizador HiDPI Canvas 2D + overlay sensorial individual
├── ui/
│   └── inspector.ts              # Inspetor em tempo real dos sensores da formiga selecionada
├── styles/
│   └── main.css                  # Estilização Vanilla CSS
└── main.ts                       # Loop principal e interação com ferramentas no canvas
```

## Como rodar localmente

```bash
npm install
npm run dev
```

## Testes e build

```bash
npm test       # Executa testes de isolamento sensorial, determinismo e forrageamento emergente
npm run build  # Verifica tipos (tsc) e gera o bundle de produção em dist/
```

## Roadmap

Veja o plano completo das fases (escavação de túneis, castas, neuroevolução offline e escala) em [ROADMAP.md](./ROADMAP.md).

O motor de simulação é headless e desacoplado da interface. Para experimentar redes neurais ou neuroevolução (NEAT / algoritmos genéticos), implemente a interface `AntBrain` (`decide(input: SensorInput): AntAction`) e injete via `world.setBrain(...)`.
