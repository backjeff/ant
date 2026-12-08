import './styles/main.css';
import {
  FormicariumRenderer,
  type BrushPreview,
  type RenderLayers,
} from './render/canvasRenderer.ts';
import type { VisualStyleId } from './render/themes.ts';
import { NeuralBrain, type NeuralGenomeJSON } from './sim/brain/neuralBrain.ts';
import type { EvoWorkerRequest, EvoWorkerResponse } from './sim/evolution/evoWorker.ts';
import type {
  SimToolAction,
  SimWorkerRequest,
  SimWorkerResponse,
} from './sim/simWorker.ts';
import type { WorldSnapshot } from './sim/snapshot.ts';
import { DEFAULT_WORLD_CONFIG, type PresetId } from './sim/types.ts';
import { renderFitnessChart, type FitnessPoint } from './ui/evolutionPanel.ts';
import { renderAntInspector } from './ui/inspector.ts';

type ToolId = 'inspect' | SimToolAction;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

const canvas = requireEl<HTMLCanvasElement>('colony-canvas');
const activeBrainLabel = requireEl<HTMLElement>('active-brain-label');
const perfBadge = requireEl<HTMLElement>('perf-badge');
const metricAnts = requireEl<HTMLElement>('metric-ants');
const metricBrood = requireEl<HTMLElement>('metric-brood');
const metricSeeds = requireEl<HTMLElement>('metric-seeds');
const metricQueenClimate = requireEl<HTMLElement>('metric-queen-climate');
const metricTicks = requireEl<HTMLElement>('metric-ticks');

const statReserveOutworld = requireEl<HTMLElement>('stat-reserve-outworld');
const statForaging = requireEl<HTMLElement>('stat-foraging');
const statNursing = requireEl<HTMLElement>('stat-nursing');
const statCleaning = requireEl<HTMLElement>('stat-cleaning');
const statDefending = requireEl<HTMLElement>('stat-defending');
const statDeliveredDug = requireEl<HTMLElement>('stat-delivered-dug');
const statLifecycle = requireEl<HTMLElement>('stat-lifecycle');

const inspectorBody = requireEl<HTMLElement>('ant-inspector-body');
const btnInstallPwa = requireEl<HTMLButtonElement>('btn-install-pwa');
const btnPlayPause = requireEl<HTMLButtonElement>('btn-play-pause');
const btnReset = requireEl<HTMLButtonElement>('btn-reset');
const btnRandomAnt = requireEl<HTMLButtonElement>('btn-random-ant');
const styleSelect = requireEl<HTMLSelectElement>('style-select');
const presetSelect = requireEl<HTMLSelectElement>('preset-select');

const btnViewClean = requireEl<HTMLButtonElement>('btn-view-clean');
const btnZoomOut = requireEl<HTMLButtonElement>('btn-zoom-out');
const btnZoomReset = requireEl<HTMLButtonElement>('btn-zoom-reset');
const btnZoomIn = requireEl<HTMLButtonElement>('btn-zoom-in');

const layerHumidity = requireEl<HTMLInputElement>('layer-humidity');
const layerTemperature = requireEl<HTMLInputElement>('layer-temperature');
const layerLight = requireEl<HTMLInputElement>('layer-light');
const layerHome = requireEl<HTMLInputElement>('layer-home');
const layerFood = requireEl<HTMLInputElement>('layer-food');
const layerDig = requireEl<HTMLInputElement>('layer-dig');
const layerBrood = requireEl<HTMLInputElement>('layer-brood');
const layerAlarm = requireEl<HTMLInputElement>('layer-alarm');
const layerSensors = requireEl<HTMLInputElement>('layer-sensors');

const paramEvap = requireEl<HTMLInputElement>('param-evap');
const paramDiff = requireEl<HTMLInputElement>('param-diff');
const paramNoise = requireEl<HTMLInputElement>('param-noise');
const paramPop = requireEl<HTMLInputElement>('param-pop');

const valEvap = requireEl<HTMLOutputElement>('val-evap');
const valDiff = requireEl<HTMLOutputElement>('val-diff');
const valNoise = requireEl<HTMLOutputElement>('val-noise');
const valPop = requireEl<HTMLOutputElement>('val-pop');

// Right-rail tabs & Neuroevolution Lab controls
const railTabInspect = requireEl<HTMLButtonElement>('rail-tab-inspect');
const railTabEvo = requireEl<HTMLButtonElement>('rail-tab-evo');
const railPaneInspect = requireEl<HTMLElement>('rail-pane-inspect');
const railPaneEvo = requireEl<HTMLElement>('rail-pane-evo');

const btnBrainBio = requireEl<HTMLButtonElement>('btn-brain-bio');
const btnBrainNeural = requireEl<HTMLButtonElement>('btn-brain-neural');
const evoStatusPill = requireEl<HTMLElement>('evo-status-pill');
const btnEvoToggle = requireEl<HTMLButtonElement>('btn-evo-toggle');
const btnEvoStep = requireEl<HTMLButtonElement>('btn-evo-step');
const btnEvoReset = requireEl<HTMLButtonElement>('btn-evo-reset');
const evoGenEl = requireEl<HTMLElement>('evo-gen');
const evoBestFitEl = requireEl<HTMLElement>('evo-best-fit');
const evoAvgFitEl = requireEl<HTMLElement>('evo-avg-fit');
const evoBestDelEl = requireEl<HTMLElement>('evo-best-del');
const evoChartEl = requireEl<HTMLElement>('evo-chart');
const btnApplyChampion = requireEl<HTMLButtonElement>('btn-apply-champion');
const btnExportGenome = requireEl<HTMLButtonElement>('btn-export-genome');
const btnImportGenome = requireEl<HTMLButtonElement>('btn-import-genome');
const inputImportGenome = requireEl<HTMLInputElement>('input-import-genome');
const evoIoFeedback = requireEl<HTMLElement>('evo-io-feedback');

const savedStyle = (() => {
  try {
    const raw = localStorage.getItem('formicarium_style_v2');
    if (raw === 'cartoon' || raw === 'realistic_ytong' || raw === 'telemetry_dark') {
      return raw as VisualStyleId;
    }
  } catch {
    // Ignore storage restrictions
  }
  return 'cartoon' as VisualStyleId;
})();

styleSelect.value = savedStyle;

const renderer = new FormicariumRenderer(
  canvas,
  DEFAULT_WORLD_CONFIG.width,
  DEFAULT_WORLD_CONFIG.height,
  savedStyle,
);

let isRunning = true;
let activeTool: ToolId = 'inspect';
let hoverBrush: BrushPreview | null = null;
let latestSnapshot: WorldSnapshot | null = null;
let frameInFlight = false;
let uiFrameCounter = 0;

// Performance telemetry (FPS + worker ms/tick)
let fpsFrames = 0;
let fpsWindowStart = performance.now();
let currentFps = 60;
let offlineReady = false;

let latestChampionGenome: NeuralGenomeJSON | null = null;
const fitnessHistory: FitnessPoint[] = [];
let evoRunning = false;

// Clean Natural View by default in Cartoon / Realistic modes; 1 tap switches to full Sensors overlay
let isCleanView = savedStyle !== 'telemetry_dark';

const layers: RenderLayers = {
  showHomePheromone: !isCleanView,
  showFoodPheromone: !isCleanView,
  showDigPheromone: !isCleanView,
  showBroodPheromone: !isCleanView,
  showAlarmPheromone: true,
  showHumidity: !isCleanView,
  showTemperature: !isCleanView,
  showLight: false,
  showAntSensors: true,
};

function syncLayerCheckboxes(): void {
  layerHumidity.checked = layers.showHumidity;
  layerTemperature.checked = layers.showTemperature;
  layerLight.checked = layers.showLight;
  layerHome.checked = layers.showHomePheromone;
  layerFood.checked = layers.showFoodPheromone;
  layerDig.checked = layers.showDigPheromone;
  layerBrood.checked = layers.showBroodPheromone;
  layerAlarm.checked = layers.showAlarmPheromone;
  layerSensors.checked = layers.showAntSensors;
  btnViewClean.textContent = isCleanView ? 'Olho Nu' : 'Sensores';
  btnViewClean.classList.toggle('active', isCleanView);
}

syncLayerCheckboxes();

function updateZoomBadge(): void {
  const z = renderer.getCamera().zoom;
  btnZoomReset.textContent = `${z.toFixed(z >= 1.95 ? 0 : 1).replace('.0', '')}×`;
}

// Thread 2: Dedicated Simulation Web Worker (keeps UI thread at 60 FPS up to 25x!)
const simWorker = new Worker(new URL('./sim/simWorker.ts', import.meta.url), {
  type: 'module',
});

function postSim(req: SimWorkerRequest): void {
  simWorker.postMessage(req);
}

simWorker.onmessage = (event: MessageEvent<SimWorkerResponse>) => {
  const msg = event.data;
  if (msg.type === 'frame') {
    latestSnapshot = msg.snapshot;
    frameInFlight = false;
  }
};

// Thread 3: Dedicated Neuroevolution Web Worker
const evoWorker = new Worker(new URL('./sim/evolution/evoWorker.ts', import.meta.url), {
  type: 'module',
});

function postEvo(req: EvoWorkerRequest): void {
  evoWorker.postMessage(req);
}

evoWorker.onmessage = (event: MessageEvent<EvoWorkerResponse>) => {
  const msg = event.data;
  if (msg.type === 'status') {
    evoRunning = msg.running;
    evoStatusPill.textContent = evoRunning ? 'Evoluindo…' : 'Parado';
    evoStatusPill.classList.toggle('running', evoRunning);
    btnEvoToggle.textContent = evoRunning ? 'Pausar Evolução' : 'Iniciar Evolução';
    if (msg.generation === 0) {
      evoGenEl.textContent = '0';
      evoBestFitEl.textContent = '0';
      evoAvgFitEl.textContent = '0';
      evoBestDelEl.textContent = '0';
      fitnessHistory.length = 0;
      latestChampionGenome = null;
      btnApplyChampion.disabled = true;
      btnExportGenome.disabled = true;
      renderFitnessChart(evoChartEl, fitnessHistory);
    }
  } else if (msg.type === 'generation') {
    const s = msg.summary;
    latestChampionGenome = s.bestGenome;
    fitnessHistory.push({
      generation: s.generation,
      bestFitness: s.bestFitness,
      avgFitness: s.avgFitness,
    });
    evoGenEl.textContent = String(s.generation);
    evoBestFitEl.textContent = String(Math.round(s.bestFitness));
    evoAvgFitEl.textContent = String(Math.round(s.avgFitness));
    evoBestDelEl.textContent = String(s.bestDelivered);
    btnApplyChampion.disabled = false;
    btnExportGenome.disabled = false;
    renderFitnessChart(evoChartEl, fitnessHistory);
    evoIoFeedback.textContent = `Gen #${s.generation} concluída em ${s.durationMs}ms · melhor fitness ${Math.round(s.bestFitness)}.`;
  }
};

function activateBrain(mode: 'bio' | 'neural', genome?: NeuralGenomeJSON): void {
  if (mode === 'bio') {
    postSim({ type: 'setBrain', mode: 'bio' });
    btnBrainBio.classList.add('active');
    btnBrainNeural.classList.remove('active');
    activeBrainLabel.textContent = 'Messor barbarus v0.9';
  } else {
    postSim({ type: 'setBrain', mode: 'neural', genome });
    btnBrainNeural.classList.add('active');
    btnBrainBio.classList.remove('active');
    const gen = genome?.generation ?? latestChampionGenome?.generation ?? 0;
    activeBrainLabel.textContent = `Neural (Gen #${gen})`;
  }
}

function brushSpecForTool(tool: ToolId): { radius: number; color: string } | null {
  switch (tool) {
    case 'food':
      return { radius: 6.5, color: 'rgba(140, 201, 82, 0.85)' };
    case 'water':
      return { radius: 4.5, color: 'rgba(56, 189, 248, 0.92)' };
    case 'humidity':
      return { radius: 8.5, color: 'rgba(59, 130, 246, 0.9)' };
    case 'heat':
      return { radius: 8.5, color: 'rgba(249, 115, 22, 0.9)' };
    case 'light':
      return { radius: 9.5, color: 'rgba(253, 224, 71, 0.9)' };
    case 'dirt':
      return { radius: 6.0, color: 'rgba(200, 139, 85, 0.9)' };
    case 'wall':
      return { radius: 4.5, color: 'rgba(176, 164, 150, 0.85)' };
    case 'intruder':
      return { radius: 3.5, color: 'rgba(239, 68, 68, 0.95)' };
    case 'alarm':
      return { radius: 7.5, color: 'rgba(226, 83, 71, 0.88)' };
    case 'erase':
      return { radius: 7.5, color: 'rgba(242, 236, 225, 0.7)' };
    case 'inspect':
      return null;
  }
}

function applyToolAt(worldX: number, worldY: number, isClick: boolean): void {
  if (activeTool === 'inspect') {
    if (isClick) {
      postSim({ type: 'pickAnt', x: worldX, y: worldY });
    }
    return;
  }
  if (activeTool === 'intruder' && !isClick) return;
  renderer.invalidateField();
  postSim({ type: 'applyTool', tool: activeTool, x: worldX, y: worldY });
}

function syncTelemetryUI(snap: WorldSnapshot): void {
  const t = snap.telemetry;
  metricAnts.textContent = `${t.workerCount}/${t.soldierCount}`;
  metricBrood.textContent = `${t.eggCount}·${t.larvaCount}·${t.pupaCount}`;
  metricSeeds.textContent = String(t.storedSeeds);
  metricQueenClimate.textContent = t.queenRelocating
    ? `Migrando · ${Math.round(t.queenHumidity * 100)}%`
    : `${Math.round(t.queenHumidity * 100)}% · ${t.queenTempC.toFixed(0)}°C`;
  metricTicks.textContent = t.tick.toLocaleString('pt-BR');

  statReserveOutworld.textContent = `${t.restingCount} / ${t.scoutsOutCount}`;
  statForaging.textContent = String(t.followingCount + t.returningCount);
  statNursing.textContent = `${t.nursingCount} (${t.broodMoved} mov.)`;
  statCleaning.textContent = `${t.carryingDirtCount} / ${t.trashExported}`;
  statDefending.textContent = String(t.defendingCount + t.alarmedCount);
  statDeliveredDug.textContent = `${t.totalDelivered} / ${t.cellsDug}`;
  statLifecycle.textContent = `${t.hatchedCount} / ${t.intrudersDefeated}`;

  const msLabel = snap.tickMs > 0 ? `${snap.tickMs.toFixed(1)}ms` : '0.1ms';
  const offlineTag = offlineReady ? ' · Offline' : '';
  perfBadge.textContent = `Worker · ${currentFps} FPS · ${msLabel}${offlineTag}`;

  renderAntInspector(inspectorBody, snap.selectedAnt);
}

// Style switcher & Natural/Sensors quick view
styleSelect.addEventListener('change', () => {
  const nextStyle = styleSelect.value as VisualStyleId;
  renderer.setStyle(nextStyle);
  try {
    localStorage.setItem('formicarium_style_v2', nextStyle);
  } catch {
    // Ignore storage restrictions
  }
  // Clean Natural View for Cartoon/Realistic, Sensors overlay for Dark Telemetry
  isCleanView = nextStyle !== 'telemetry_dark';
  layers.showHumidity = !isCleanView;
  layers.showTemperature = !isCleanView;
  layers.showHomePheromone = !isCleanView;
  layers.showFoodPheromone = !isCleanView;
  layers.showDigPheromone = !isCleanView;
  layers.showBroodPheromone = !isCleanView;
  syncLayerCheckboxes();
});

btnViewClean.addEventListener('click', () => {
  isCleanView = !isCleanView;
  layers.showHumidity = !isCleanView;
  layers.showTemperature = !isCleanView;
  layers.showHomePheromone = !isCleanView;
  layers.showFoodPheromone = !isCleanView;
  layers.showDigPheromone = !isCleanView;
  layers.showBroodPheromone = !isCleanView;
  syncLayerCheckboxes();
});

btnZoomIn.addEventListener('click', () => {
  renderer.zoomAtCenter(1.4);
  updateZoomBadge();
});

btnZoomOut.addEventListener('click', () => {
  renderer.zoomAtCenter(1 / 1.4);
  updateZoomBadge();
});

btnZoomReset.addEventListener('click', () => {
  renderer.resetCamera();
  updateZoomBadge();
});

// Right-rail tabs
railTabInspect.addEventListener('click', () => {
  railTabInspect.classList.add('active');
  railTabEvo.classList.remove('active');
  railPaneInspect.classList.remove('hidden');
  railPaneEvo.classList.add('hidden');
});

railTabEvo.addEventListener('click', () => {
  railTabEvo.classList.add('active');
  railTabInspect.classList.remove('active');
  railPaneEvo.classList.remove('hidden');
  railPaneInspect.classList.add('hidden');
});

// Brain switcher & Neuroevolution controls
btnBrainBio.addEventListener('click', () => activateBrain('bio'));
btnBrainNeural.addEventListener('click', () =>
  activateBrain('neural', latestChampionGenome ?? undefined),
);

btnEvoToggle.addEventListener('click', () => {
  postEvo(evoRunning ? { type: 'pause' } : { type: 'start' });
});

btnEvoStep.addEventListener('click', () => {
  postEvo({ type: 'step' });
});

btnEvoReset.addEventListener('click', () => {
  postEvo({ type: 'reset', config: { seed: Math.floor(Math.random() * 1000000) } });
  evoIoFeedback.textContent = 'População neural reiniciada com novos pesos aleatórios.';
});

btnApplyChampion.addEventListener('click', () => {
  if (!latestChampionGenome) return;
  activateBrain('neural', latestChampionGenome);
  evoIoFeedback.textContent = `Campeão Gen #${latestChampionGenome.generation} aplicado ao vivo na colônia!`;
});

btnExportGenome.addEventListener('click', () => {
  if (!latestChampionGenome) return;
  const blob = new Blob([JSON.stringify(latestChampionGenome, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `formicarium-genome-gen${latestChampionGenome.generation}.json`;
  a.click();
  URL.revokeObjectURL(url);
  evoIoFeedback.textContent = `Genoma Gen #${latestChampionGenome.generation} exportado em JSON.`;
});

btnImportGenome.addEventListener('click', () => {
  inputImportGenome.click();
});

inputImportGenome.addEventListener('change', async () => {
  const file = inputImportGenome.files?.[0];
  if (!file) return;
  try {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as NeuralGenomeJSON;
    const validated = NeuralBrain.fromJSON(parsed).toJSON();
    latestChampionGenome = validated;
    btnApplyChampion.disabled = false;
    btnExportGenome.disabled = false;
    activateBrain('neural', validated);
    evoIoFeedback.textContent = `Genoma importado (Gen #${validated.generation}, fitness ${validated.fitness}) e ativado!`;
  } catch (err) {
    evoIoFeedback.textContent = `Erro ao importar JSON: ${(err as Error).message}`;
  } finally {
    inputImportGenome.value = '';
  }
});

// Playback & world controls
btnPlayPause.addEventListener('click', () => {
  isRunning = !isRunning;
  btnPlayPause.textContent = isRunning ? 'Pausar' : 'Continuar';
  postSim({ type: 'setRunning', running: isRunning });
});

btnReset.addEventListener('click', () => {
  renderer.resetCamera();
  updateZoomBadge();
  postSim({
    type: 'loadPreset',
    preset: presetSelect.value as PresetId,
    seed: Math.floor(Math.random() * 100000),
    initialAnts: Number(paramPop.value),
  });
});

btnRandomAnt.addEventListener('click', () => {
  postSim({ type: 'selectRandomAnt' });
});

presetSelect.addEventListener('change', () => {
  renderer.resetCamera();
  updateZoomBadge();
  postSim({
    type: 'loadPreset',
    preset: presetSelect.value as PresetId,
    initialAnts: Number(paramPop.value),
  });
});

document.querySelectorAll<HTMLButtonElement>('.btn-chip[data-speed]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const speed = Number(btn.dataset.speed ?? 1);
    postSim({ type: 'setSpeed', stepsPerFrame: speed });
    document
      .querySelectorAll('.btn-chip[data-speed]')
      .forEach((other) => other.classList.remove('active'));
    btn.classList.add('active');
  });
});

document.querySelectorAll<HTMLButtonElement>('.tool-btn[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTool = (btn.dataset.tool as ToolId) ?? 'inspect';
    document
      .querySelectorAll('.tool-btn[data-tool]')
      .forEach((other) => other.classList.remove('active'));
    btn.classList.add('active');
    canvas.style.cursor = activeTool === 'inspect' ? 'grab' : 'crosshair';
  });
});

function refreshCleanFlag(): void {
  isCleanView =
    !layers.showHumidity &&
    !layers.showTemperature &&
    !layers.showHomePheromone &&
    !layers.showFoodPheromone &&
    !layers.showDigPheromone &&
    !layers.showBroodPheromone;
  btnViewClean.textContent = isCleanView ? 'Olho Nu' : 'Sensores';
  btnViewClean.classList.toggle('active', isCleanView);
}

layerHumidity.addEventListener('change', () => {
  layers.showHumidity = layerHumidity.checked;
  refreshCleanFlag();
});
layerTemperature.addEventListener('change', () => {
  layers.showTemperature = layerTemperature.checked;
  refreshCleanFlag();
});
layerLight.addEventListener('change', () => {
  layers.showLight = layerLight.checked;
  refreshCleanFlag();
});
layerHome.addEventListener('change', () => {
  layers.showHomePheromone = layerHome.checked;
  refreshCleanFlag();
});
layerFood.addEventListener('change', () => {
  layers.showFoodPheromone = layerFood.checked;
  refreshCleanFlag();
});
layerDig.addEventListener('change', () => {
  layers.showDigPheromone = layerDig.checked;
  refreshCleanFlag();
});
layerBrood.addEventListener('change', () => {
  layers.showBroodPheromone = layerBrood.checked;
  refreshCleanFlag();
});
layerAlarm.addEventListener('change', () => {
  layers.showAlarmPheromone = layerAlarm.checked;
});
layerSensors.addEventListener('change', () => {
  layers.showAntSensors = layerSensors.checked;
});

paramEvap.addEventListener('input', () => {
  const v = Number(paramEvap.value);
  valEvap.textContent = v.toFixed(4);
  postSim({ type: 'updateConfig', patch: { evaporationRate: v } });
});
paramDiff.addEventListener('input', () => {
  const v = Number(paramDiff.value);
  valDiff.textContent = v.toFixed(2);
  postSim({ type: 'updateConfig', patch: { diffusionRate: v } });
});
paramNoise.addEventListener('input', () => {
  const v = Number(paramNoise.value);
  valNoise.textContent = v.toFixed(2);
  postSim({ type: 'updateConfig', patch: { exploreNoise: v } });
});
paramPop.addEventListener('input', () => {
  valPop.textContent = paramPop.value;
});

// Touch-first Pointer Handling: 2-finger pinch-to-zoom + pan + 1-finger inspect/pan/brush
const activePointers = new Map<number, { x: number; y: number }>();
let lastPinchDist = 0;
let lastPinchCenter: { x: number; y: number } | null = null;
let dragStartPos: { x: number; y: number } | null = null;
let lastPanPos: { x: number; y: number } | null = null;
let didPanDrag = false;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 2) {
    // Enter 2-finger pinch/pan gesture (works with any tool!)
    const pts = Array.from(activePointers.values());
    lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    lastPinchCenter = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
    didPanDrag = true;
    return;
  }

  dragStartPos = { x: e.clientX, y: e.clientY };
  lastPanPos = { x: e.clientX, y: e.clientY };
  didPanDrag = false;

  if (activeTool !== 'inspect') {
    const pos = renderer.clientToWorld(e.clientX, e.clientY);
    applyToolAt(pos.x, pos.y, true);
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  // 2-finger pinch-to-zoom & pan
  if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const center = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };

    if (lastPinchDist > 8 && dist > 8) {
      renderer.zoomAtClient(center.x, center.y, dist / lastPinchDist);
      updateZoomBadge();
    }
    if (lastPinchCenter) {
      renderer.panByDisplay(center.x - lastPinchCenter.x, center.y - lastPinchCenter.y);
    }
    lastPinchDist = dist;
    lastPinchCenter = center;
    return;
  }

  const pos = renderer.clientToWorld(e.clientX, e.clientY);
  const spec = brushSpecForTool(activeTool);
  hoverBrush = spec
    ? { worldX: pos.x, worldY: pos.y, radius: spec.radius, color: spec.color }
    : null;

  if (activePointers.size === 1) {
    if (activeTool === 'inspect') {
      if (dragStartPos && Math.hypot(e.clientX - dragStartPos.x, e.clientY - dragStartPos.y) > 5) {
        didPanDrag = true;
      }
      if (didPanDrag && lastPanPos && renderer.getCamera().zoom > 1.01) {
        renderer.panByDisplay(e.clientX - lastPanPos.x, e.clientY - lastPanPos.y);
      }
      lastPanPos = { x: e.clientX, y: e.clientY };
    } else if (activeTool !== 'intruder') {
      applyToolAt(pos.x, pos.y, false);
    }
  }
});

canvas.addEventListener('pointerup', (e) => {
  const wasSingleInspectTap =
    activePointers.size === 1 && activeTool === 'inspect' && !didPanDrag;
  activePointers.delete(e.pointerId);

  if (activePointers.size < 2) {
    lastPinchDist = 0;
    lastPinchCenter = null;
  }

  if (wasSingleInspectTap) {
    const pos = renderer.clientToWorld(e.clientX, e.clientY);
    applyToolAt(pos.x, pos.y, true);
  }
});

canvas.addEventListener('pointercancel', (e) => {
  activePointers.delete(e.pointerId);
  lastPinchDist = 0;
  lastPinchCenter = null;
});

canvas.addEventListener('pointerleave', () => {
  hoverBrush = null;
});

// Desktop wheel zoom centered on cursor
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    renderer.zoomAtClient(e.clientX, e.clientY, factor);
    updateZoomBadge();
  },
  { passive: false },
);

// PWA Offline Service Worker registration + Install Prompt
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e as BeforeInstallPromptEvent;
  btnInstallPwa.classList.remove('hidden');
});

btnInstallPwa.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  await deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  btnInstallPwa.classList.add('hidden');
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then(() => {
      offlineReady = true;
    })
    .catch(() => {
      // Non-fatal in dev or restricted contexts
    });
}

const resizeObserver = new ResizeObserver(() => {
  renderer.resize();
});
resizeObserver.observe(canvas);

renderFitnessChart(evoChartEl, fitnessHistory);

function frame(now: number): void {
  // Backpressure-controlled Worker stepping: request next frame only when worker finished previous
  if (!frameInFlight) {
    frameInFlight = true;
    postSim({ type: 'requestFrame' });
  }

  if (latestSnapshot) {
    renderer.renderSnapshot(latestSnapshot, layers, hoverBrush);

    uiFrameCounter++;
    if (uiFrameCounter >= 4) {
      uiFrameCounter = 0;
      syncTelemetryUI(latestSnapshot);
    }
  }

  fpsFrames++;
  if (now - fpsWindowStart >= 500) {
    currentFps = Math.round((fpsFrames * 1000) / Math.max(1, now - fpsWindowStart));
    fpsFrames = 0;
    fpsWindowStart = now;
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
