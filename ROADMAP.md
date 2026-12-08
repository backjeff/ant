# Roadmap — Formicarium

Plano evolutivo do **Formicarium**, ordenado para que cada fase construa a base biológica e arquitetônica da seguinte sem retrabalho.

---

## Fase 1 — MVP Biológico *(Concluída — v0.1)*
* Motor *headless* determinístico com isolamento sensorial estrito (`SensorInput -> AntBrain -> AntAction`).
* 3 canais de feromônio em *double-buffer* (`HOME`, `FOOD`, `ALARM`), grade espacial `O(1)` e trofalaxia por contato.
* Cérebro reativo biológico (antenas Braitenberg + FSM + variação individual de limiares), 3 cenários e inspetor individual em tempo real.

## Fase 2 — Terreno Escavável e Estigmergia Arquitetônica *(Concluída — v0.2)*
* **Objetivo:** enriquecer o ambiente físico antes de adicionar castas especializadas ou treinar modelos de ML.
* **Entregas:**
  * Células de **terra escavável** (com compactação), **rocha impenetrável** e **detritos/terra solta**.
  * Ações locais de escavar, carregar grão de terra/detrito e depositar em áreas abertas ou pilhas existentes.
  * Novo canal de feromônio de escavação (`DIG`) para coordenação emergente de túneis e câmaras sem planta baixa central.
  * Novo cenário **Subterrâneo Escavável** + ferramentas de pincel para terra e detritos.

## Fase 3 — Ciclo de Vida, Castas e Divisão Natural de Trabalho *(Concluída — v0.3)*
* **Objetivo:** dar propósito biológico real às tarefas internas e externas da colônia.
* **Entregas:**
  * **Rainha e cria** (ovos → larvas → pupas → operárias/soldados), com feromônio local de fome da cria (`BROOD`).
  * **Divisão de trabalho emergente** via *Response Threshold Model* (Forrageadoras, Escavadoras, Nutrizes, Faxineiras/Coveiras e Soldados com proporção adaptativa sob ataque).
  * **Eventos de ameaça** (besouros intrusos) dando função defensiva prática ao feromônio `ALARM` e aos soldados.

## Fase 4 — Cérebro Neural & Neuroevolução Offline *(Concluída — v0.4)*
* **Objetivo:** evoluir comportamentos coletivos com Machine Learning mantendo 100% do isolamento sensorial.
* **Entregas:**
  * `NeuralBrain` implementando a mesma interface `AntBrain` (mini rede neural MLP 24→14→8 em `Float32Array` sobre `SensorInput` estritamente local).
  * **Neuroevolução por colônia** (Algoritmo Genético com elitismo, torneio, crossover e mutação gaussiana) rodando em *Web Worker* acelerado, avaliando *fitness* coletivo.
  * Gráfico ao vivo de evolução por geração, exportação/importação de genomas em JSON e alternância instantânea entre `BiologicalBrain` e `NeuralBrain`.

## Fase 5 — Escala, Performance e Experiência Offline/Mobile *(Concluída — v0.5)*
* **Objetivo:** escalar a simulação e torná-la instalável e fluida em qualquer dispositivo.
* **Entregas:**
  * **Arquitetura Dual Web Worker** (`simWorker.ts` para a simulação principal a até `25×` com buffers *Transferable* + `evoWorker.ts` para neuroevolução em paralelo, preservando 60 FPS na UI).
  * **PWA offline-first** (`manifest.webmanifest`, `sw.js`, ícone SVG e botão de instalação na tela inicial) + layout mobile touch-first.
  * **Deploy automatizado no GitHub Pages** via GitHub Actions (`.github/workflows/deploy-pages.yml`).
  * *(Futuro opcional para 10.000+ formigas)* Aceleração de feromônios em **WebGPU** ou núcleo em **Rust/WASM** preservando a interface em TypeScript.
