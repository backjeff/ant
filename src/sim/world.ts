import { BiologicalBrain } from './brain/biologicalBrain.ts';
import { EnvironmentGrid } from './grid.ts';
import { SeededRng } from './rng.ts';
import { SpatialHash } from './spatialHash.ts';
import {
  DEFAULT_WORLD_CONFIG,
  Terrain,
  type AntAgent,
  type AntBrain,
  type AntennaReading,
  type PresetId,
  type SensorInput,
  type WorldConfig,
  type WorldTelemetry,
} from './types.ts';

/**
 * Headless biological ant colony simulation engine (v0.2).
 *
 * Completely decoupled from DOM / Canvas rendering so it can run at arbitrary speed,
 * be tested deterministically in Node/Vitest, or drive future neuroevolution runs.
 */
export class AntColonyWorld {
  config: WorldConfig;
  readonly grid: EnvironmentGrid;
  readonly spatialHash: SpatialHash;
  readonly ants: AntAgent[] = [];

  private brain: AntBrain;
  private rng: SeededRng;
  private nextAntId = 1;

  tickCount = 0;
  colonyFood = 0;
  totalDelivered = 0;
  cellsDug = 0;
  trophallaxisEvents = 0;
  nestX: number;
  nestY: number;
  nestRadius = 8.5;
  currentPreset: PresetId = 'subterranean_colony';

  constructor(
    config: Partial<WorldConfig> = {},
    brain: AntBrain = new BiologicalBrain(),
    initialPreset: PresetId = 'subterranean_colony',
  ) {
    this.config = { ...DEFAULT_WORLD_CONFIG, ...config };
    this.grid = new EnvironmentGrid(this.config.width, this.config.height);
    this.spatialHash = new SpatialHash(this.config.width, this.config.height, 4);
    this.brain = brain;
    this.rng = new SeededRng(this.config.seed);
    this.nestX = Math.floor(this.config.width * 0.5);
    this.nestY = Math.floor(this.config.height * 0.5);

    this.loadPreset(initialPreset);
  }

  setBrain(brain: AntBrain): void {
    this.brain = brain;
  }

  getBrain(): AntBrain {
    return this.brain;
  }

  updateConfig(patch: Partial<WorldConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  loadPreset(preset: PresetId, seedOverride?: number): void {
    this.currentPreset = preset;
    const seed = seedOverride ?? this.config.seed;
    this.rng = new SeededRng(seed);
    this.grid.clear();
    this.ants.length = 0;
    this.nextAntId = 1;
    this.tickCount = 0;
    this.colonyFood = 0;
    this.totalDelivered = 0;
    this.cellsDug = 0;
    this.trophallaxisEvents = 0;

    const w = this.config.width;
    const h = this.config.height;

    if (preset === 'subterranean_colony') {
      // Glass-wall formicarium cross-section:
      // Open surface clearing along the top + rich compact soil below with
      // buried food pockets, basalt rock veins, starter shaft, and subterranean nest.
      const surfaceY = Math.floor(h * 0.22);
      for (let y = surfaceY; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          this.grid.setCellTerrain(x, y, Terrain.Dirt, 2);
        }
      }

      // Natural uneven soil horizon line
      for (let x = 2; x < w - 2; x++) {
        const wave = Math.round(Math.sin(x * 0.08) * 2 + Math.cos(x * 0.19) * 1.2);
        if (wave < 0) {
          for (let dy = wave; dy < 0; dy++) {
            this.grid.setCellTerrain(x, surfaceY + dy, Terrain.Dirt, 2);
          }
        } else if (wave > 0) {
          for (let dy = 0; dy < wave; dy++) {
            this.grid.setCellTerrain(x, surfaceY + dy, Terrain.Floor);
          }
        }
      }

      // Subterranean nest chamber
      this.nestX = Math.floor(w * 0.5);
      this.nestY = Math.floor(h * 0.52);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius + 1.5, Terrain.Floor);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      // Starter entrance shaft from surface down to nest chamber
      for (let y = surfaceY - 3; y <= this.nestY; y++) {
        const wobble = Math.round(Math.sin(y * 0.12) * 1.6);
        for (let dx = -2; dx <= 2; dx++) {
          const gx = this.nestX + wobble + dx;
          if (!this.grid.isNest(gx, y)) {
            this.grid.setCellTerrain(gx, y, Terrain.Floor);
          }
        }
      }

      // Two short starter side stubs off the nest to spark organic branching
      for (let dx = -15; dx <= 15; dx++) {
        const gx = this.nestX + dx;
        for (let dy = -1; dy <= 1; dy++) {
          if (!this.grid.isNest(gx, this.nestY + dy)) {
            this.grid.setCellTerrain(gx, this.nestY + dy, Terrain.Floor);
          }
        }
      }

      // Surface food sources
      this.grid.paintCircleFood(w * 0.19, surfaceY * 0.55, 7, 8);
      this.grid.paintCircleFood(w * 0.81, surfaceY * 0.52, 7.5, 8);

      // Buried underground food/root pockets waiting to be breached by tunnels!
      const buriedPockets = [
        { x: w * 0.28, y: h * 0.54, r: 6.5 },
        { x: w * 0.72, y: h * 0.5, r: 7.0 },
        { x: w * 0.36, y: h * 0.78, r: 6.5 },
        { x: w * 0.66, y: h * 0.79, r: 7.0 },
      ];
      for (const pocket of buriedPockets) {
        this.grid.paintCircleTerrain(pocket.x, pocket.y, pocket.r, Terrain.Floor);
        this.grid.paintCircleFood(pocket.x, pocket.y, pocket.r - 0.8, 9);
      }

      // Natural impenetrable basalt stone veins underground
      this.grid.paintCircleTerrain(w * 0.38, h * 0.39, 5.5, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.63, h * 0.38, 6.0, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.5, h * 0.76, 6.5, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.18, h * 0.68, 7.0, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.83, h * 0.68, 7.0, Terrain.Wall);

      // Subtle starter loose soil grains near surface entrance
      this.grid.paintCircleDebris(this.nestX - 6, surfaceY - 2, 2.5, 2);
      this.grid.paintCircleDebris(this.nestX + 6, surfaceY - 2, 2.5, 2);
    } else if (preset === 'open_meadow') {
      this.nestX = Math.floor(w * 0.5);
      this.nestY = Math.floor(h * 0.5);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      this.grid.paintCircleFood(w * 0.2, h * 0.26, 9, 8);
      this.grid.paintCircleFood(w * 0.81, h * 0.3, 10, 8);
      this.grid.paintCircleFood(w * 0.74, h * 0.78, 9, 8);
      this.grid.paintCircleFood(w * 0.24, h * 0.76, 8, 7);

      this.grid.paintCircleTerrain(w * 0.34, h * 0.38, 7, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.37, h * 0.42, 6, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.65, h * 0.58, 8, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.69, h * 0.54, 6, Terrain.Wall);
    } else if (preset === 'double_bridge') {
      this.nestX = Math.floor(w * 0.22);
      this.nestY = Math.floor(h * 0.5);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      this.grid.paintCircleFood(w * 0.8, h * 0.5, 13, 10);

      const wallX = Math.floor(w * 0.5);
      for (let y = 2; y < h - 2; y++) {
        const isShortGap = y >= Math.floor(h * 0.43) && y <= Math.floor(h * 0.53);
        const isLongGap = y >= Math.floor(h * 0.82) && y <= Math.floor(h * 0.92);
        if (!isShortGap && !isLongGap) {
          for (let dx = -4; dx <= 4; dx++) {
            this.grid.setCellTerrain(wallX + dx, y, Terrain.Wall);
          }
        }
      }
      for (let x = wallX - 24; x <= wallX + 24; x++) {
        for (let dy = -3; dy <= 3; dy++) {
          this.grid.setCellTerrain(x, Math.floor(h * 0.74) + dy, Terrain.Wall);
        }
      }
      this.grid.rebuildNestCache();
    } else if (preset === 'foraging_rings') {
      this.nestX = Math.floor(w * 0.5);
      this.nestY = Math.floor(h * 0.5);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      const ringR = 34;
      for (let deg = 0; deg < 360; deg += 2) {
        if (
          deg > 348 ||
          deg < 12 ||
          (deg > 82 && deg < 104) ||
          (deg > 172 && deg < 194) ||
          (deg > 262 && deg < 284)
        ) {
          continue;
        }
        const rad = (deg * Math.PI) / 180;
        const wx = this.nestX + Math.cos(rad) * ringR;
        const wy = this.nestY + Math.sin(rad) * ringR;
        this.grid.paintCircleTerrain(wx, wy, 2.8, Terrain.Dirt, 2);
      }

      this.grid.paintCircleFood(w * 0.16, h * 0.22, 9, 8);
      this.grid.paintCircleFood(w * 0.84, h * 0.22, 9, 8);
      this.grid.paintCircleFood(w * 0.84, h * 0.78, 9, 8);
      this.grid.paintCircleFood(w * 0.16, h * 0.78, 9, 8);
      this.grid.paintCircleFood(w * 0.5, h * 0.12, 7, 7);
    }

    for (let i = 0; i < 35; i++) {
      this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);
    }

    for (let i = 0; i < this.config.initialAnts; i++) {
      this.spawnAntAtNest();
    }
    this.rebuildSpatialHash();
  }

  spawnAntAtNest(): AntAgent | null {
    if (this.ants.length >= this.config.maxAnts) return null;
    const angle = this.rng.range(0, Math.PI * 2);
    const dist = this.rng.range(0, this.nestRadius * 0.78);
    const x = this.nestX + Math.cos(angle) * dist;
    const y = this.nestY + Math.sin(angle) * dist;

    // Individual biological diversity (Response Threshold Model):
    // Varying foodThreshold & digThreshold creates organic division of labor.
    const ant: AntAgent = {
      id: this.nextAntId++,
      x,
      y,
      angle: this.rng.range(0, Math.PI * 2),
      energy: this.rng.range(0.78, 1.0),
      cargo: 'none',
      carryingFood: false,
      stepsSinceNest: 0,
      stepsSinceFood: 9999,
      stepsSinceDig: 9999,
      age: 0,
      foodThreshold: this.rng.range(0.004, 0.022),
      digThreshold: this.rng.range(0.12, 0.92),
      wanderNoise: this.config.exploreNoise * this.rng.range(0.75, 1.35),
      uTurnTicks: 0,
      state: 'exploring',
      lastSensor: null,
      lastAction: null,
    };

    this.ants.push(ant);
    return ant;
  }

  /**
   * Advances the entire biological simulation by 1 deterministic fixed tick.
   */
  tick(): void {
    this.tickCount++;
    this.rebuildSpatialHash();

    const maxTurn = this.config.maxTurnRate;
    const baseSpeed = this.config.antSpeed;
    const digReach = this.config.antennaReach * 0.88;

    for (let i = 0; i < this.ants.length; i++) {
      const ant = this.ants[i];
      const neighbor = this.spatialHash.findNearestNeighbor(ant, 2.3);
      const sensor = this.buildSensorInput(ant, neighbor);
      const action = this.brain.decide(sensor);

      ant.lastSensor = sensor;
      ant.lastAction = action;
      ant.state = action.stateLabel;
      ant.age++;

      if (action.triggerUTurn) {
        ant.uTurnTicks = 3;
      } else if (ant.uTurnTicks > 0) {
        ant.uTurnTicks--;
      }

      const turnCap = ant.uTurnTicks > 0 ? 1.15 : maxTurn;
      const clampedTurn = Math.max(-turnCap, Math.min(turnCap, action.turnDelta));
      ant.angle = this.wrapAngle(ant.angle + clampedTurn);

      // Local effector: excavate dirt cell directly ahead of mandibles
      if (action.dig && ant.cargo === 'none') {
        const tx = ant.x + Math.cos(ant.angle) * digReach;
        const ty = ant.y + Math.sin(ant.angle) * digReach;
        const result = this.grid.excavateAt(tx, ty, 1);
        if (result.dugGrain) {
          ant.cargo = 'dirt';
          ant.carryingFood = false;
          ant.stepsSinceDig = 0;
          if (result.cellCleared) {
            this.cellsDug++;
          }
        }
      }

      // Local effector: locomotion with solid wall/dirt collision
      const speedFactor = Math.max(0, Math.min(1.4, action.speedFactor));
      const stepDist = baseSpeed * speedFactor;
      const nx = ant.x + Math.cos(ant.angle) * stepDist;
      const ny = ant.y + Math.sin(ant.angle) * stepDist;

      if (!this.grid.isSolid(nx, ny)) {
        ant.x = nx;
        ant.y = ny;
      } else {
        ant.angle = this.wrapAngle(ant.angle + (this.rng.next() < 0.5 ? 1.15 : -1.15));
      }

      // Local effector: pickup food / debris or drop cargo
      if (action.pickupFood && ant.cargo === 'none') {
        if (this.grid.takeFoodAt(ant.x, ant.y)) {
          ant.cargo = 'food';
          ant.carryingFood = true;
          ant.stepsSinceFood = 0;
        }
      } else if (action.pickupDebris && ant.cargo === 'none') {
        if (this.grid.takeDebrisAt(ant.x, ant.y)) {
          ant.cargo = 'debris';
          ant.carryingFood = false;
          ant.stepsSinceDig = 0;
        }
      } else if (action.dropCargo && ant.cargo !== 'none') {
        if (ant.cargo === 'food') {
          if (this.grid.isNest(ant.x, ant.y)) {
            this.colonyFood += 1;
            this.totalDelivered += 1;
            ant.energy = Math.min(1, ant.energy + 0.35);
            ant.stepsSinceNest = 0;
          } else {
            this.grid.dropFoodAt(ant.x, ant.y);
          }
        } else {
          // Drop dirt or debris grain onto open ground (forms organic spoil mounds)
          this.grid.dropDebrisAt(ant.x, ant.y);
        }
        ant.cargo = 'none';
        ant.carryingFood = false;
      }

      // Local effector: chemical pheromone secretion
      if (action.emitChannel && action.emitAmount > 0) {
        this.grid.depositPheromone(action.emitChannel, ant.x, ant.y, action.emitAmount);
      }

      // Local effector: trophallaxis
      if (action.shareEnergy && neighbor && ant.energy > 0.65 && neighbor.energy < 0.55) {
        const transfer = Math.min(0.14, (ant.energy - neighbor.energy) * 0.35);
        if (transfer > 0.02) {
          ant.energy -= transfer;
          neighbor.energy = Math.min(1, neighbor.energy + transfer);
          this.trophallaxisEvents++;
        }
      }

      // Update strictly internal proprioception counters
      if (this.grid.isNest(ant.x, ant.y)) {
        ant.stepsSinceNest = 0;
        ant.energy = Math.min(1, ant.energy + 0.008);
      } else {
        ant.stepsSinceNest++;
        ant.energy = Math.max(0.12, ant.energy - 0.00032 * (0.5 + speedFactor * 0.5));
      }

      ant.stepsSinceFood = ant.cargo === 'food'
        ? ant.stepsSinceFood + 1
        : Math.min(9999, ant.stepsSinceFood + 1);
      ant.stepsSinceDig = ant.cargo === 'dirt' || ant.cargo === 'debris'
        ? ant.stepsSinceDig + 1
        : Math.min(9999, ant.stepsSinceDig + 1);
    }

    this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);

    if (
      this.colonyFood >= this.config.nestSpawnCost &&
      this.ants.length < this.config.maxAnts
    ) {
      this.colonyFood -= this.config.nestSpawnCost;
      this.spawnAntAtNest();
    }
  }

  /**
   * Constructs the strictly local `SensorInput` for a single ant.
   */
  buildSensorInput(ant: AntAgent, neighbor: AntAgent | null): SensorInput {
    const reach = this.config.antennaReach;
    const spread = this.config.antennaAngle;

    const left = this.sampleAntenna(
      ant.x + Math.cos(ant.angle - spread) * reach,
      ant.y + Math.sin(ant.angle - spread) * reach,
    );
    const center = this.sampleAntenna(
      ant.x + Math.cos(ant.angle) * (reach * 0.88),
      ant.y + Math.sin(ant.angle) * (reach * 0.88),
    );
    const right = this.sampleAntenna(
      ant.x + Math.cos(ant.angle + spread) * reach,
      ant.y + Math.sin(ant.angle + spread) * reach,
    );

    const underfoot = {
      home: this.grid.samplePheromone('home', ant.x, ant.y),
      food: this.grid.samplePheromone('food', ant.x, ant.y),
      alarm: this.grid.samplePheromone('alarm', ant.x, ant.y),
      dig: this.grid.samplePheromone('dig', ant.x, ant.y),
      hasFood: this.grid.getFoodAt(ant.x, ant.y) >= 1,
      hasDebris: this.grid.getDebrisAt(ant.x, ant.y) >= 1,
      isNest: this.grid.isNest(ant.x, ant.y),
      openNeighbors: this.grid.countOpenNeighbors(ant.x, ant.y),
    };

    const contact = neighbor
      ? {
          touchedAnt: true,
          otherCarryingFood: neighbor.cargo === 'food',
          otherCargo: neighbor.cargo,
          otherEnergy: neighbor.energy,
          otherState: neighbor.state,
        }
      : {
          touchedAnt: false,
          otherCarryingFood: false,
          otherCargo: 'none' as const,
          otherEnergy: 0,
          otherState: null,
        };

    return {
      antennae: { left, center, right },
      underfoot,
      contact,
      internal: {
        energy: ant.energy,
        cargo: ant.cargo,
        carryingFood: ant.cargo === 'food',
        stepsSinceNest: ant.stepsSinceNest,
        stepsSinceFood: ant.stepsSinceFood,
        stepsSinceDig: ant.stepsSinceDig,
        age: ant.age,
        foodThreshold: ant.foodThreshold,
        digThreshold: ant.digThreshold,
        wanderNoise:
          (ant.wanderNoise / Math.max(0.05, DEFAULT_WORLD_CONFIG.exploreNoise)) *
          this.config.exploreNoise,
        uTurnTicks: ant.uTurnTicks,
      },
      randomA: this.rng.next(),
      randomB: this.rng.next(),
    };
  }

  getAntById(id: number): AntAgent | null {
    for (let i = 0; i < this.ants.length; i++) {
      if (this.ants[i].id === id) return this.ants[i];
    }
    return null;
  }

  pickAntNear(worldX: number, worldY: number, radius = 6): AntAgent | null {
    return this.spatialHash.findNearestToPoint(worldX, worldY, radius);
  }

  getTelemetry(): WorldTelemetry {
    let carryingCount = 0;
    let exploringCount = 0;
    let followingCount = 0;
    let returningCount = 0;
    let diggingCount = 0;
    let carryingDirtCount = 0;
    let alarmedCount = 0;

    for (let i = 0; i < this.ants.length; i++) {
      const ant = this.ants[i];
      if (ant.cargo === 'food') carryingCount++;
      switch (ant.state) {
        case 'exploring':
        case 'resting':
          exploringCount++;
          break;
        case 'following_food':
          followingCount++;
          break;
        case 'returning_home':
          returningCount++;
          break;
        case 'digging':
          diggingCount++;
          break;
        case 'carrying_dirt':
        case 'cleaning':
          carryingDirtCount++;
          break;
        case 'alarmed':
          alarmedCount++;
          break;
      }
    }

    return {
      tick: this.tickCount,
      antCount: this.ants.length,
      colonyFood: this.colonyFood,
      totalDelivered: this.totalDelivered,
      foodRemaining: this.grid.totalFoodRemaining(),
      cellsDug: this.cellsDug,
      debrisCount: this.grid.totalDebrisCount(),
      carryingCount,
      exploringCount,
      followingCount,
      returningCount,
      diggingCount,
      carryingDirtCount,
      alarmedCount,
      trophallaxisEvents: this.trophallaxisEvents,
    };
  }

  private sampleAntenna(x: number, y: number): AntennaReading {
    const isDirt = this.grid.isDirt(x, y);
    const blocked = this.grid.isSolid(x, y);
    if (blocked) {
      return {
        home: 0,
        food: 0,
        alarm: 0,
        dig: 0,
        blocked: true,
        isDirt,
        hasFood: false,
        hasDebris: false,
        isNest: false,
      };
    }

    return {
      home: this.grid.samplePheromoneSmooth('home', x, y),
      food: this.grid.samplePheromoneSmooth('food', x, y),
      alarm: this.grid.samplePheromoneSmooth('alarm', x, y),
      dig: this.grid.samplePheromoneSmooth('dig', x, y),
      blocked: false,
      isDirt: false,
      hasFood: this.grid.getFoodAt(x, y) >= 1,
      hasDebris: this.grid.getDebrisAt(x, y) >= 1,
      isNest: this.grid.isNest(x, y),
    };
  }

  private rebuildSpatialHash(): void {
    this.spatialHash.clear();
    for (let i = 0; i < this.ants.length; i++) {
      this.spatialHash.insert(this.ants[i]);
    }
  }

  private wrapAngle(rad: number): number {
    const twoPi = Math.PI * 2;
    let a = rad % twoPi;
    if (a < 0) a += twoPi;
    return a;
  }
}
