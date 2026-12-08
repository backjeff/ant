import './styles/main.css';
import {
  FormicariumRenderer,
  type BrushPreview,
  type RenderLayers,
} from './render/canvasRenderer.ts';
import { BiologicalBrain } from './sim/brain/biologicalBrain.ts';
import { NeuralBrain, type NeuralGenomeJSON } from './sim/brain/neuralBrain.ts';
import type { EvoWorkerRequest, EvoWorkerResponse } from './sim/evolution/evoWorker.ts';
import { SeededRng } from './sim/rng.ts';
import { Terrain, type PresetId } from './sim/types.ts';
import { AntColonyWorld } from './sim/world.ts';
import { renderFitnessChart, type FitnessPoint } from './ui/evolutionPanel.ts';
import { renderAntInspector } from './ui/inspector.ts';

type ToolId = 'inspect' | 'food' | 'dirt' | 'wall' | 'intruder' | 'alarm' | 'erase';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

const canvas = requireEl<HTMLCanvasElement>('colony-canvas');
const activeBrainLabel = requireEl<HTMLElement>('active-brain-label');
const metricAnts = requireEl<HTMLElement>('metric-ants');
const metricBrood = requireEl<HTMLElement>('metric-brood');
const metricDelivered = requireEl<HTMLElement>('metric-delivered');
const metricDug = requireEl<HTMLElement>('metric-dug');
const metricTicks = requireEl<HTMLElement>('metric-ticks');

const statForaging = requireEl<HTMLElement>('stat-foraging');
const statDigging = requireEl<HTMLElement>('stat-digging');
const statNursing = requireEl<HTMLElement>('stat-nursing');
const statDefending = requireEl<HTMLElement>('stat-defending');
const statLifecycle = requireEl<HTMLElement>('stat-lifecycle');

const inspectorBody = requireEl<HTMLElement>('ant-inspector-body');
const btnPlayPause = requireEl<HTMLButtonElement>('btn-play-pause');
const btnReset = requireEl<HTMLButtonElement>('btn-reset');
const btnRandomAnt = requireEl<HTMLButtonElement>('btn-random-ant');
const presetSelect = requireEl<HTMLSelectElement>('preset-select');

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

const bioBrain = new BiologicalBrain();
let currentNeuralBrain: NeuralBrain = NeuralBrain.createRandom(new SeededRng(42019));
let latestChampionGenome: NeuralGenomeJSON | null = null;
const fitnessHistory: FitnessPoint[] = [];
let evoRunning = false;

const world = new AntColonyWorld({}, bioBrain, 'subterranean_colony');
const renderer = new FormicariumRenderer(canvas, world.config.width, world.config.height);

let isRunning = true;
let stepsPerFrame = 1;
let activeTool: ToolId = 'inspect';
let selectedAntId: number | null = world.ants[0]?.id ?? null;
let isPointerDown = false;
let hoverBrush: BrushPreview | null = null;
let uiFrameCounter = 0;

const layers: RenderLayers = {
  showHomePheromone: true,
  showFoodPheromone: true,
  showDigPheromone: true,
  showBroodPheromone: true,
  showAlarmPheromone: true,
  showAntSensors: true,
};

// Dedicated offline Web Worker for background colony neuroevolution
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

function activateBrain(mode: 'bio' | 'neural'): void {
  if (mode === 'bio') {
    world.setBrain(bioBrain);
    btnBrainBio.classList.add('active');
    btnBrainNeural.classList.remove('active');
    activeBrainLabel.textContent = 'Biológico v0.3';
  } else {
    world.setBrain(currentNeuralBrain);
    btnBrainNeural.classList.add('active');
    btnBrainBio.classList.remove('active');
    activeBrainLabel.textContent = currentNeuralBrain.name;
  }
}

function brushSpecForTool(tool: ToolId): { radius: number; color: string } | null {
  switch (tool) {
    case 'food':
      return { radius: 6.5, color: 'rgba(140, 201, 82, 0.85)' };
    case 'dirt':
      return { radius: 6.0, color: 'rgba(200, 139, 85, 0.9)' };
    case 'wall':
      return { radius: 4.5, color: 'rgba(176, 164, 150, 0.85)' };
    case 'intruder':
      return { radius: 3.5, color: 'rgba(239, 68, 68, 0.95)' };
    case 'alarm':
      return { radius: 7.5, color: 'rgba(226, 83, 71, 0.88)' };
    case 'erase':
      return { radius: 7.0, color: 'rgba(242, 236, 225, 0.7)' };
    case 'inspect':
      return null;
  }
}

function applyToolAt(worldX: number, worldY: number, isClick: boolean): void {
  if (activeTool === 'inspect') {
    const picked = world.pickAntNear(worldX, worldY, 7);
    if (picked) {
      selectedAntId = picked.id;
      renderAntInspector(inspectorBody, picked);
    }
    return;
  }

  if (activeTool === 'intruder') {
    if (isClick) {
      world.spawnIntruder(worldX, worldY);
    }
    return;
  }

  if (activeTool === 'food') {
    world.grid.paintCircleFood(worldX, worldY, 6.5, 8);
  } else if (activeTool === 'dirt') {
    world.grid.paintCircleTerrain(worldX, worldY, 6.0, Terrain.Dirt, 2);
  } else if (activeTool === 'wall') {
    world.grid.paintCircleTerrain(worldX, worldY, 4.5, Terrain.Wall);
  } else if (activeTool === 'alarm') {
    world.grid.paintCircleAlarm(worldX, worldY, 7.5);
  } else if (activeTool === 'erase') {
    world.grid.eraseCircle(worldX, worldY, 7.0);
  }
}

function syncTelemetryUI(): void {
  const t = world.getTelemetry();
  metricAnts.textContent = `${t.workerCount}/${t.soldierCount}`;
  metricBrood.textContent = `${t.eggCount}·${t.larvaCount}·${t.pupaCount}`;
  metricDelivered.textContent = String(t.totalDelivered);
  metricDug.textContent = String(t.cellsDug);
  metricTicks.textContent = t.tick.toLocaleString('pt-BR');

  statForaging.textContent = String(t.followingCount + t.returningCount);
  statDigging.textContent = String(t.diggingCount + t.carryingDirtCount);
  statNursing.textContent = String(t.nursingCount);
  statDefending.textContent = String(t.defendingCount + t.alarmedCount);
  statLifecycle.textContent = `${t.hatchedCount} / ${t.intrudersDefeated}`;

  let selectedAnt = selectedAntId !== null ? world.getAntById(selectedAntId) : null;
  if (!selectedAnt && world.ants.length > 0) {
    selectedAnt = world.ants[0];
    selectedAntId = selectedAnt.id;
  }
  renderAntInspector(inspectorBody, selectedAnt);
}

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
btnBrainNeural.addEventListener('click', () => activateBrain('neural'));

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
  currentNeuralBrain = NeuralBrain.fromJSON(latestChampionGenome);
  activateBrain('neural');
  evoIoFeedback.textContent = `Campeão Gen #${currentNeuralBrain.generation} aplicado ao vivo na colônia!`;
});

btnExportGenome.addEventListener('click', () => {
  const genome = latestChampionGenome ?? currentNeuralBrain.toJSON();
  const blob = new Blob([JSON.stringify(genome, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `formicarium-genome-gen${genome.generation}.json`;
  a.click();
  URL.revokeObjectURL(url);
  evoIoFeedback.textContent = `Genoma Gen #${genome.generation} exportado em JSON.`;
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
    currentNeuralBrain = NeuralBrain.fromJSON(parsed);
    latestChampionGenome = currentNeuralBrain.toJSON();
    btnApplyChampion.disabled = false;
    btnExportGenome.disabled = false;
    activateBrain('neural');
    evoIoFeedback.textContent = `Genoma importado (Gen #${currentNeuralBrain.generation}, fitness ${currentNeuralBrain.fitness}) e ativado!`;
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
});

btnReset.addEventListener('click', () => {
  const preset = presetSelect.value as PresetId;
  world.updateConfig({ initialAnts: Number(paramPop.value) });
  world.loadPreset(preset, Math.floor(Math.random() * 100000));
  selectedAntId = world.ants[0]?.id ?? null;
  world.tick();
  syncTelemetryUI();
});

btnRandomAnt.addEventListener('click', () => {
  if (world.ants.length === 0) return;
  const idx = Math.floor(Math.random() * world.ants.length);
  selectedAntId = world.ants[idx].id;
  syncTelemetryUI();
});

presetSelect.addEventListener('change', () => {
  const preset = presetSelect.value as PresetId;
  world.updateConfig({ initialAnts: Number(paramPop.value) });
  world.loadPreset(preset);
  selectedAntId = world.ants[0]?.id ?? null;
  world.tick();
  syncTelemetryUI();
});

document.querySelectorAll<HTMLButtonElement>('.btn-chip[data-speed]').forEach((btn) => {
  btn.addEventListener('click', () => {
    stepsPerFrame = Number(btn.dataset.speed ?? 1);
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
    canvas.style.cursor = activeTool === 'inspect' ? 'pointer' : 'crosshair';
  });
});

layerHome.addEventListener('change', () => {
  layers.showHomePheromone = layerHome.checked;
});
layerFood.addEventListener('change', () => {
  layers.showFoodPheromone = layerFood.checked;
});
layerDig.addEventListener('change', () => {
  layers.showDigPheromone = layerDig.checked;
});
layerBrood.addEventListener('change', () => {
  layers.showBroodPheromone = layerBrood.checked;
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
  world.updateConfig({ evaporationRate: v });
});
paramDiff.addEventListener('input', () => {
  const v = Number(paramDiff.value);
  valDiff.textContent = v.toFixed(2);
  world.updateConfig({ diffusionRate: v });
});
paramNoise.addEventListener('input', () => {
  const v = Number(paramNoise.value);
  valNoise.textContent = v.toFixed(2);
  world.updateConfig({ exploreNoise: v });
});
paramPop.addEventListener('input', () => {
  valPop.textContent = paramPop.value;
});

canvas.addEventListener('pointerdown', (e) => {
  isPointerDown = true;
  canvas.setPointerCapture(e.pointerId);
  const pos = renderer.clientToWorld(e.clientX, e.clientY);
  applyToolAt(pos.x, pos.y, true);
});

canvas.addEventListener('pointermove', (e) => {
  const pos = renderer.clientToWorld(e.clientX, e.clientY);
  const spec = brushSpecForTool(activeTool);
  hoverBrush = spec
    ? { worldX: pos.x, worldY: pos.y, radius: spec.radius, color: spec.color }
    : null;
  if (isPointerDown && activeTool !== 'inspect' && activeTool !== 'intruder') {
    applyToolAt(pos.x, pos.y, false);
  }
});

canvas.addEventListener('pointerup', () => {
  isPointerDown = false;
});

canvas.addEventListener('pointerleave', () => {
  isPointerDown = false;
  hoverBrush = null;
});

const resizeObserver = new ResizeObserver(() => {
  renderer.resize();
});
resizeObserver.observe(canvas);

renderFitnessChart(evoChartEl, fitnessHistory);
world.tick();
syncTelemetryUI();

function frame(): void {
  if (isRunning) {
    for (let i = 0; i < stepsPerFrame; i++) {
      world.tick();
    }
  }

  renderer.render(world, layers, selectedAntId, hoverBrush);

  uiFrameCounter++;
  if (uiFrameCounter >= 4) {
    uiFrameCounter = 0;
    syncTelemetryUI();
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
