import './styles/main.css';
import {
  FormicariumRenderer,
  type BrushPreview,
  type RenderLayers,
} from './render/canvasRenderer.ts';
import { Terrain, type PresetId } from './sim/types.ts';
import { AntColonyWorld } from './sim/world.ts';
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

const world = new AntColonyWorld({}, undefined, 'subterranean_colony');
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
