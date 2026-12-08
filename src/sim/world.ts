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
 * Headless biological ant colony simulation engine.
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
  trophallaxisEvents = 0;
  nestX: number;
  nestY: number;
  nestRadius = 8.5;
  currentPreset: PresetId = 'open_meadow';

  constructor(config: Partial<WorldConfig> = {}, brain: AntBrain = new BiologicalBrain()) {
    this.config = { ...DEFAULT_WORLD_CONFIG, ...config };
    this.grid = new EnvironmentGrid(this.config.width, this.config.height);
    this.spatialHash = new SpatialHash(this.config.width, this.config.height, 4);
    this.brain = brain;
    this.rng = new SeededRng(this.config.seed);
    this.nestX = Math.floor(this.config.width * 0.5);
    this.nestY = Math.floor(this.config.height * 0.5);

    this.loadPreset('open_meadow');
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
    this.trophallaxisEvents = 0;

    const w = this.config.width;
    const h = this.config.height;

    if (preset === 'open_meadow') {
      this.nestX = Math.floor(w * 0.5);
      this.nestY = Math.floor(h * 0.5);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      // Rich organic food clusters distributed at varying distances
      this.grid.paintCircleFood(w * 0.2, h * 0.26, 9, 8);
      this.grid.paintCircleFood(w * 0.81, h * 0.3, 10, 8);
      this.grid.paintCircleFood(w * 0.74, h * 0.78, 9, 8);
      this.grid.paintCircleFood(w * 0.24, h * 0.76, 8, 7);

      // Natural rock outcrops creating organic detours
      this.grid.paintCircleTerrain(w * 0.34, h * 0.38, 7, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.37, h * 0.42, 6, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.65, h * 0.58, 8, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.69, h * 0.54, 6, Terrain.Wall);
    } else if (preset === 'double_bridge') {
      // Classic Goss/Deneubourg double-bridge experiment:
      // Nest on left, large food source on right, central rock barrier with
      // one SHORT upper passage and one LONG lower detour.
      this.nestX = Math.floor(w * 0.22);
      this.nestY = Math.floor(h * 0.5);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      // Large food cache on the right side
      this.grid.paintCircleFood(w * 0.8, h * 0.5, 13, 10);

      // Central rock divider wall with two asymmetric gaps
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
      // Subtle extra baffle near bottom detour so it is genuinely longer
      for (let x = wallX - 24; x <= wallX + 24; x++) {
        for (let dy = -3; dy <= 3; dy++) {
          this.grid.setCellTerrain(x, Math.floor(h * 0.74) + dy, Terrain.Wall);
        }
      }
      this.grid.rebuildNestCache();
    } else if (preset === 'foraging_rings') {
      // Concentric chamber walls with narrow portals + scattered food pockets
      this.nestX = Math.floor(w * 0.5);
      this.nestY = Math.floor(h * 0.5);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      const ringR = 34;
      for (let deg = 0; deg < 360; deg += 2) {
        // Leave 4 natural tunnel openings
        if (
          (deg > 348 || deg < 12) ||
          (deg > 82 && deg < 104) ||
          (deg > 172 && deg < 194) ||
          (deg > 262 && deg < 284)
        ) {
          continue;
        }
        const rad = (deg * Math.PI) / 180;
        const wx = this.nestX + Math.cos(rad) * ringR;
        const wy = this.nestY + Math.sin(rad) * ringR;
        this.grid.paintCircleTerrain(wx, wy, 2.8, Terrain.Wall);
      }

      // Food caches outside the ring
      this.grid.paintCircleFood(w * 0.16, h * 0.22, 9, 8);
      this.grid.paintCircleFood(w * 0.84, h * 0.22, 9, 8);
      this.grid.paintCircleFood(w * 0.84, h * 0.78, 9, 8);
      this.grid.paintCircleFood(w * 0.16, h * 0.78, 9, 8);
      this.grid.paintCircleFood(w * 0.5, h * 0.12, 7, 7);
    }

    // Pre-seed gentle initial nest odor gradient (equivalent to 35 ticks of empty nest diffusion)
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
    // Some workers are sensitive trail-followers, others are bold independent scouts.
    const ant: AntAgent = {
      id: this.nextAntId++,
      x,
      y,
      angle: this.rng.range(0, Math.PI * 2),
      energy: this.rng.range(0.78, 1.0),
      carryingFood: false,
      stepsSinceNest: 0,
      stepsSinceFood: 9999,
      age: 0,
      foodThreshold: this.rng.range(0.004, 0.022),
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

    // 1. Rebuild spatial index for O(1) physical contact sensing
    this.rebuildSpatialHash();

    // 2. Let each autonomous ant perceive locally, think, and act
    const maxTurn = this.config.maxTurnRate;
    const baseSpeed = this.config.antSpeed;

    for (let i = 0; i < this.ants.length; i++) {
      const ant = this.ants[i];
      const neighbor = this.spatialHash.findNearestNeighbor(ant, 2.3);
      const sensor = this.buildSensorInput(ant, neighbor);
      const action = this.brain.decide(sensor);

      ant.lastSensor = sensor;
      ant.lastAction = action;
      ant.state = action.stateLabel;
      ant.age++;

      // Apply local effector: U-turn reflex counter
      if (action.triggerUTurn) {
        ant.uTurnTicks = 3;
      } else if (ant.uTurnTicks > 0) {
        ant.uTurnTicks--;
      }

      // Apply local effector: steering (clamped unless in U-turn reflex)
      const turnCap = ant.uTurnTicks > 0 ? 1.15 : maxTurn;
      const clampedTurn = Math.max(-turnCap, Math.min(turnCap, action.turnDelta));
      ant.angle = this.wrapAngle(ant.angle + clampedTurn);

      // Apply local effector: locomotion with solid wall collision
      const speedFactor = Math.max(0, Math.min(1.4, action.speedFactor));
      const stepDist = baseSpeed * speedFactor;
      const nx = ant.x + Math.cos(ant.angle) * stepDist;
      const ny = ant.y + Math.sin(ant.angle) * stepDist;

      if (!this.grid.isWall(nx, ny)) {
        ant.x = nx;
        ant.y = ny;
      } else {
        // Physical bounce off solid rock/border
        ant.angle = this.wrapAngle(ant.angle + (this.rng.next() < 0.5 ? 1.15 : -1.15));
      }

      // Apply local effector: food pickup / drop
      if (action.pickupFood && !ant.carryingFood) {
        if (this.grid.takeFoodAt(ant.x, ant.y)) {
          ant.carryingFood = true;
          ant.stepsSinceFood = 0;
        }
      } else if (action.dropFood && ant.carryingFood) {
        if (this.grid.isNest(ant.x, ant.y)) {
          ant.carryingFood = false;
          this.colonyFood += 1;
          this.totalDelivered += 1;
          ant.energy = Math.min(1, ant.energy + 0.35);
          ant.stepsSinceNest = 0;
        } else {
          this.grid.dropFoodAt(ant.x, ant.y);
          ant.carryingFood = false;
        }
      }

      // Apply local effector: chemical pheromone gland secretion
      if (action.emitChannel && action.emitAmount > 0) {
        this.grid.depositPheromone(action.emitChannel, ant.x, ant.y, action.emitAmount);
      }

      // Apply local effector: trophallaxis (mouth-to-mouth energy sharing with adjacent nestmate)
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
        // Recharge inside nest gently
        ant.energy = Math.min(1, ant.energy + 0.008);
      } else {
        ant.stepsSinceNest++;
        ant.energy = Math.max(0.12, ant.energy - 0.00032 * (0.5 + speedFactor * 0.5));
      }

      if (ant.carryingFood) {
        ant.stepsSinceFood++;
      } else {
        ant.stepsSinceFood = Math.min(9999, ant.stepsSinceFood + 1);
      }
    }

    // 3. Advance pheromone diffusion & evaporation
    this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);

    // 4. Colony organic growth: spawn a new worker when enough food is stored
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
   * No global coordinates, no food positions, no nest vector.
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
      hasFood: this.grid.getFoodAt(ant.x, ant.y) >= 1,
      isNest: this.grid.isNest(ant.x, ant.y),
    };

    const contact = neighbor
      ? {
          touchedAnt: true,
          otherCarryingFood: neighbor.carryingFood,
          otherEnergy: neighbor.energy,
          otherState: neighbor.state,
        }
      : {
          touchedAnt: false,
          otherCarryingFood: false,
          otherEnergy: 0,
          otherState: null,
        };

    return {
      antennae: { left, center, right },
      underfoot,
      contact,
      internal: {
        energy: ant.energy,
        carryingFood: ant.carryingFood,
        stepsSinceNest: ant.stepsSinceNest,
        stepsSinceFood: ant.stepsSinceFood,
        age: ant.age,
        foodThreshold: ant.foodThreshold,
        wanderNoise: (ant.wanderNoise / Math.max(0.05, DEFAULT_WORLD_CONFIG.exploreNoise)) * this.config.exploreNoise,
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
    let alarmedCount = 0;

    for (let i = 0; i < this.ants.length; i++) {
      const ant = this.ants[i];
      if (ant.carryingFood) carryingCount++;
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
      carryingCount,
      exploringCount,
      followingCount,
      returningCount,
      alarmedCount,
      trophallaxisEvents: this.trophallaxisEvents,
    };
  }

  private sampleAntenna(x: number, y: number): AntennaReading {
    const blocked = this.grid.isWall(x, y);
    if (blocked) {
      return {
        home: 0,
        food: 0,
        alarm: 0,
        blocked: true,
        hasFood: false,
        isNest: false,
      };
    }

    return {
      home: this.grid.samplePheromoneSmooth('home', x, y),
      food: this.grid.samplePheromoneSmooth('food', x, y),
      alarm: this.grid.samplePheromoneSmooth('alarm', x, y),
      blocked: false,
      hasFood: this.grid.getFoodAt(x, y) >= 1,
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
