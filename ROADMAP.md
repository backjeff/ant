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

## Fase 6 — Formicário Labirinto *Messor barbarus* & Microclima Real *(Concluída — v0.6)*
* **Objetivo:** simular a auto-organização espacial de câmaras em um formicário de labirinto pré-construído (Ytong/acrílico + Arena Externa) inspirada na biologia real de ***Messor barbarus*** (formiga colheitadeira), sem nenhum rótulo fixo de sala.
* **Entregas:**
  * **3 campos físicos de microclima** com solver físico Gauss-Seidel SOR: **umidade relativa (`% UR`)**, **temperatura (`20°C–32°C`)** e **luminosidade (`Outworld` claro vs. labirinto escuro)**.
  * **Cenário padrão `Formicário Labirinto (Messor barbarus)`** com 7 câmaras conectadas, esponja de hidratação, cabo térmico, Arena Externa clara, pratos de sementes e bebedouro — com **zero células `Terrain.Nest` fixas**.
  * **Rainha móvel** que avalia umidade, escuridão e temperatura localmente e migra por conta própria até a câmara real ideal, irradiando `HOME` dali.
  * **Zoneamento emergente de cria e recursos:** ovos/larvas levados a câmaras escuras e úmidas; pupas movidas para câmaras quentes e moderadamente secas (acelerando a metamorfose); **celeiros secos de sementes** (`< 44% UR`) com evacuação de sementes úmidas, deterioração por mofo (`> 62% UR`), moagem em pão de formiga + cascas; hidratação por água/trofalaxia e **necroforese** levando lixo para a Arena Externa clara e seca.
  * **Novos pincéis e mapas de calor interativos:** pincéis de **Água**, **Umidade**, **Calor** e **Luz**, camadas visuais de microclima e telemetria de Celeiro e clima da Rainha.

## Fase 7 — Economia de Forrageamento Real: Reserva Inativa, Batedoras e Recrutamento Antenal *(Concluída — v0.7)*
* **Objetivo:** substituir o passeio aleatório em massa pelo algoritmo biológico real de baixa exploração basal com mobilização rápida sob demanda.
* **Entregas:**
  * **Reserva inativa no ninho (~60% da colônia — Charbonneau & Dornhaus):** operárias não-batedoras descansam calmamente nas câmaras escuras e no vestíbulo, economizando água e energia até serem recrutadas.
  * **Batedoras inteligentes (~14% — tigmotaxia + varredura estilo Lévy):** poucas exploradoras patrulham a Arena Externa seguindo paredes/bordas com trajetos mais retos, cobrindo grande área rapidamente.
  * **Recrutamento por encontros antenais (algoritmo de Deborah Gordon):** quando uma batedora volta com semente, seu *motor display* (`exciteNeighbors`) e a trilha `FOOD` acordam em cascata a reserva estacionada no vestíbulo, formando uma fila rápida que volta ao repouso assim que a comida acaba.
  * **Migração visível da Rainha + PWA *network-first*:** pausa inicial de reconhecimento, caminhada suave com etiqueta `"Rainha migrando"` no Canvas e `sw.js` atualizado para entregar novas versões imediatamente no celular.

## Fase 8 — Gráficos Realistas 2.5D (Ytong Macro), Câmera Zoom/Pinça e Switch de Estilos *(Concluída — v0.8)*
* **Objetivo:** elevar a qualidade visual para parecer um formicário real visto de cima, mantendo 60 FPS no smartphone e arquitetura extensível de temas.
* **Entregas:**
  * **Arquitetura de Temas (`src/render/themes.ts`):** seletor instantâneo de estilo visual com **Realista (Ytong / Macro)** como padrão + **Telemetria Escura**, pronto para receber novos estilos (Atlas Científico, Pixel Art HD, etc.).
  * **Profundidade 2.5D e Gesso Poroso:** *Ambient Occlusion* e sombra direcional pré-computada nas bordas das câmaras, porosidade de gesso Ytong que escurece naturalmente nas zonas úmidas, areia clara na Arena Externa e divisória de acrílico.
  * **Hardware real do formicário:** esponja de hidratação porosa na parede esquerda, cabo térmico discreto no topo, tubo de ensaio de vidro com coluna d'água + tampão de algodão branco e sementes variadas/celeiros dourados com sombra.
  * **Anatomia fiel de *Messor barbarus*:** corpo preto-castanho quitinoso com reflexo especular, **cabeça vermelho-cobre nas Majors e na Rainha**, e **6 patas animadas em marcha trípode** (que param quando em repouso).
  * **Câmera Zoom/Pan Touch-First + Modo Olho Nu:** pinça com 2 dedos no celular (`1×` a `4.2×`), arrastar para mover, roda do mouse no desktop, botões compactos `− / 1× / +` e alternância rápida **Olho Nu / Sensores**.

## Fase 9 — Motor de Sprites 60 FPS Mobile & Tema Cartoon Leve *(Concluída — v0.9)*
* **Objetivo:** eliminar gargalos de renderização vetorial no smartphone e entregar um tema **Cartoon (Leve)** ultra fluido e expressivo sem sacrificar o estilo Realista Ytong.
* **Entregas:**
  * **Banco de Sprites Offscreen (`AntSpriteBank`):** Operárias, Majors e Rainha pré-renderizados por tema com 2 quadros de marcha trípode + repouso, trocando ~3.100 chamadas vetoriais por `drawImage` acelerado na GPU (~10× mais rápido no celular).
  * **Zero elipses por semente na Arena + Batching em 2 chamadas nos Celeiros:** elimina ~1.200 `ellipse+stroke` por frame e renderiza toda a cria em 3 chamadas em lote.
  * **Tema `Cartoon (Leve)`:** contornos limpos em tinta escura, formigas expressivas com olhinhos, paredes de argila estilizadas e contraste máximo em telas pequenas — agora como estilo padrão (com **Realista Ytong** e **Telemetria Escura** igualmente acelerados no seletor).
  * **Atualização inteligente do terreno + DPR mobile:** `putImageData` sob demanda (15–30 Hz enquanto formigas/câmera rodam a 60 FPS) e `dpr` otimizado em telas móveis.
