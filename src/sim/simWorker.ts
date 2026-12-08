import { BiologicalBrain } from './brain/biologicalBrain.ts';
import { NeuralBrain, type NeuralGenomeJSON } from './brain/neuralBrain.ts';
import { SeededRng } from './rng.ts';
import { buildWorldSnapshot, type WorldSnapshot } from './snapshot.ts';
import { Terrain, type PresetId, type WorldConfig } from './types.ts';
import { AntColonyWorld } from './world.ts';

export type SimToolAction =
  | 'food'
  | 'water'
  | 'humidity'
  | 'heat'
  | 'light'
  | 'dirt'
  | 'wall'
  | 'intruder'
  | 'alarm'
  | 'erase';

export type SimWorkerRequest =
  | { type: 'setRunning'; running: boolean }
  | { type: 'setSpeed'; stepsPerFrame: number }
  | { type: 'loadPreset'; preset: PresetId; seed?: number; initialAnts?: number }
  | { type: 'updateConfig'; patch: Partial<WorldConfig> }
  | { type: 'setBrain'; mode: 'bio' | 'neural'; genome?: NeuralGenomeJSON }
  | { type: 'applyTool'; tool: SimToolAction; x: number; y: number }
  | { type: 'pickAnt'; x: number; y: number }
  | { type: 'selectRandomAnt' }
  | { type: 'requestFrame' };

export type SimWorkerResponse = {
  type: 'frame';
  snapshot: WorldSnapshot;
};

const bioBrain = new BiologicalBrain();
let neuralBrain = NeuralBrain.createRandom(new SeededRng(42019));
const world = new AntColonyWorld({}, bioBrain, 'messor_formicarium');

let isRunning = true;
let stepsPerFrame = 1;
let selectedAntId: number | null = world.ants[0]?.id ?? null;
let lastTickMs = 0;

// Perform initial tick so selected ant immediately carries sensor readings
world.tick();

function emitSnapshot(): void {
  const { snapshot, transferables } = buildWorldSnapshot(world, selectedAntId, lastTickMs);
  if (snapshot.selectedAnt) {
    selectedAntId = snapshot.selectedAnt.id;
  }
  const msg: SimWorkerResponse = { type: 'frame', snapshot };
  self.postMessage(msg, { transfer: transferables });
}

self.onmessage = (event: MessageEvent<SimWorkerRequest>) => {
  const req = event.data;

  switch (req.type) {
    case 'setRunning':
      isRunning = req.running;
      break;

    case 'setSpeed':
      stepsPerFrame = Math.max(1, Math.min(25, req.stepsPerFrame));
      break;

    case 'loadPreset':
      if (req.initialAnts !== undefined) {
        world.updateConfig({ initialAnts: req.initialAnts });
      }
      world.loadPreset(req.preset, req.seed);
      selectedAntId = world.ants[0]?.id ?? null;
      world.tick();
      emitSnapshot();
      break;

    case 'updateConfig':
      world.updateConfig(req.patch);
      break;

    case 'setBrain':
      if (req.mode === 'bio') {
        world.setBrain(bioBrain);
      } else {
        if (req.genome) {
          neuralBrain = NeuralBrain.fromJSON(req.genome);
        }
        world.setBrain(neuralBrain);
      }
      emitSnapshot();
      break;

    case 'applyTool':
      if (req.tool === 'food') {
        world.grid.paintCircleFood(req.x, req.y, 6.5, 8);
      } else if (req.tool === 'water') {
        world.grid.paintCircleWater(req.x, req.y, 4.5);
      } else if (req.tool === 'humidity') {
        world.grid.paintCircleHumiditySource(req.x, req.y, 8.5, 1.0);
        world.grid.stepMicroclimate(18, false);
      } else if (req.tool === 'heat') {
        world.grid.paintCircleHeatSource(req.x, req.y, 8.5, 1.0);
        world.grid.stepMicroclimate(18, false);
      } else if (req.tool === 'light') {
        world.grid.paintCircleLightSource(req.x, req.y, 9.5, 0.96);
        world.grid.stepMicroclimate(12, false);
      } else if (req.tool === 'dirt') {
        world.grid.paintCircleTerrain(req.x, req.y, 6.0, Terrain.Dirt, 2);
      } else if (req.tool === 'wall') {
        world.grid.paintCircleTerrain(req.x, req.y, 4.5, Terrain.Wall);
      } else if (req.tool === 'intruder') {
        world.spawnIntruder(req.x, req.y);
      } else if (req.tool === 'alarm') {
        world.grid.paintCircleAlarm(req.x, req.y, 7.5);
      } else if (req.tool === 'erase') {
        world.grid.eraseCircle(req.x, req.y, 7.5);
        if (world.grid.hasMicroclimate) {
          world.grid.stepMicroclimate(14, false);
        }
      }
      break;

    case 'pickAnt': {
      const picked = world.pickAntNear(req.x, req.y, 8);
      if (picked) {
        selectedAntId = picked.id;
        emitSnapshot();
      }
      break;
    }

    case 'selectRandomAnt':
      if (world.ants.length > 0) {
        const idx = Math.floor(Math.random() * world.ants.length);
        selectedAntId = world.ants[idx].id;
        emitSnapshot();
      }
      break;

    case 'requestFrame': {
      if (isRunning) {
        const t0 = performance.now();
        for (let i = 0; i < stepsPerFrame; i++) {
          world.tick();
        }
        const elapsed = performance.now() - t0;
        lastTickMs = elapsed / stepsPerFrame;
      }
      emitSnapshot();
      break;
    }
  }
};
