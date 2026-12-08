import { BiologicalBrain } from './brain/biologicalBrain.ts';
import { EnvironmentGrid } from './grid.ts';
import { SeededRng } from './rng.ts';
import { SpatialHash } from './spatialHash.ts';
import {
  DEFAULT_WORLD_CONFIG,
  Terrain,
  type AntAgent,
  type AntBrain,
  type AntCaste,
  type AntennaReading,
  type BroodEntity,
  type IntruderEntity,
  type PresetId,
  type QueenEntity,
  type SensorInput,
  type WorldConfig,
  type WorldTelemetry,
} from './types.ts';

/**
 * Headless biological ant colony simulation engine (v0.3).
 *
 * Includes Queen & full brood metamorphosis (egg -> larva -> pupa -> adult),
 * caste polymorphism (workers & soldiers), BROOD nursing pheromone, and
 * predatory intruder beetles defended locally via ALARM stigmergy.
 */
export class AntColonyWorld {
  config: WorldConfig;
  readonly grid: EnvironmentGrid;
  readonly spatialHash: SpatialHash;
  readonly ants: AntAgent[] = [];
  readonly brood: BroodEntity[] = [];
  readonly intruders: IntruderEntity[] = [];
  queen: QueenEntity;

  private brain: AntBrain;
  private rng: SeededRng;
  private nextAntId = 1;
  private nextBroodId = 1;
  private nextIntruderId = 1;

  tickCount = 0;
  colonyFood = 0;
  totalDelivered = 0;
  cellsDug = 0;
  hatchedCount = 0;
  intrudersDefeated = 0;
  trophallaxisEvents = 0;
  recentAlarmMemory = 0;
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
    this.queen = {
      x: this.nestX,
      y: this.nestY,
      angle: 0,
      energy: 1,
      layCooldown: 30,
      eggsLaid: 0,
    };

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
    this.brood.length = 0;
    this.intruders.length = 0;
    this.nextAntId = 1;
    this.nextBroodId = 1;
    this.nextIntruderId = 1;
    this.tickCount = 0;
    this.colonyFood = 8; // Small starter colony store for initial brood
    this.totalDelivered = 0;
    this.cellsDug = 0;
    this.hatchedCount = 0;
    this.intrudersDefeated = 0;
    this.trophallaxisEvents = 0;
    this.recentAlarmMemory = 0;

    const w = this.config.width;
    const h = this.config.height;

    if (preset === 'subterranean_colony') {
      const surfaceY = Math.floor(h * 0.22);
      for (let y = surfaceY; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          this.grid.setCellTerrain(x, y, Terrain.Dirt, 2);
        }
      }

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

      this.nestX = Math.floor(w * 0.5);
      this.nestY = Math.floor(h * 0.52);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius + 1.5, Terrain.Floor);
      this.grid.paintCircleTerrain(this.nestX, this.nestY, this.nestRadius, Terrain.Nest);

      for (let y = surfaceY - 3; y <= this.nestY; y++) {
        const wobble = Math.round(Math.sin(y * 0.12) * 1.6);
        for (let dx = -2; dx <= 2; dx++) {
          const gx = this.nestX + wobble + dx;
          if (!this.grid.isNest(gx, y)) {
            this.grid.setCellTerrain(gx, y, Terrain.Floor);
          }
        }
      }

      for (let dx = -15; dx <= 15; dx++) {
        const gx = this.nestX + dx;
        for (let dy = -1; dy <= 1; dy++) {
          if (!this.grid.isNest(gx, this.nestY + dy)) {
            this.grid.setCellTerrain(gx, this.nestY + dy, Terrain.Floor);
          }
        }
      }

      this.grid.paintCircleFood(w * 0.19, surfaceY * 0.55, 7, 8);
      this.grid.paintCircleFood(w * 0.81, surfaceY * 0.52, 7.5, 8);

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

      this.grid.paintCircleTerrain(w * 0.38, h * 0.39, 5.5, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.63, h * 0.38, 6.0, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.5, h * 0.76, 6.5, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.18, h * 0.68, 7.0, Terrain.Wall);
      this.grid.paintCircleTerrain(w * 0.83, h * 0.68, 7.0, Terrain.Wall);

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

    // Place the Queen at the heart of the nest chamber
    this.queen = {
      x: this.nestX,
      y: this.nestY,
      angle: this.rng.range(0, Math.PI * 2),
      energy: 0.95,
      layCooldown: 40,
      eggsLaid: 0,
    };

    // Starter nursery brood inside the nest (eggs, hungry larvae, pupae)
    for (let i = 0; i < 4; i++) this.spawnBroodNearQueen('egg');
    for (let i = 0; i < 5; i++) this.spawnBroodNearQueen('larva');
    for (let i = 0; i < 3; i++) this.spawnBroodNearQueen('pupa');

    for (let i = 0; i < 35; i++) {
      this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);
    }

    for (let i = 0; i < this.config.initialAnts; i++) {
      const caste: AntCaste = this.rng.next() < 0.16 ? 'soldier' : 'worker';
      this.spawnAntAtNest(caste);
    }
    this.rebuildSpatialHash();
  }

  spawnAntAtNest(casteOverride?: AntCaste): AntAgent | null {
    if (this.ants.length >= this.config.maxAnts) return null;
    const angle = this.rng.range(0, Math.PI * 2);
    const dist = this.rng.range(1.2, this.nestRadius * 0.78);
    const x = this.nestX + Math.cos(angle) * dist;
    const y = this.nestY + Math.sin(angle) * dist;

    // Adaptive soldier ratio: rises when colony recently experienced alarm
    const soldierProb = this.recentAlarmMemory > 0.2 ? 0.36 : 0.16;
    const caste: AntCaste = casteOverride ?? (this.rng.next() < soldierProb ? 'soldier' : 'worker');
    const maxHp = caste === 'soldier' ? 28 : 11;

    const ant: AntAgent = {
      id: this.nextAntId++,
      caste,
      x,
      y,
      angle: this.rng.range(0, Math.PI * 2),
      hp: maxHp,
      maxHp,
      energy: this.rng.range(0.78, 1.0),
      cargo: 'none',
      carryingFood: false,
      stepsSinceNest: 0,
      stepsSinceFood: 9999,
      stepsSinceDig: 9999,
      age: 0,
      maxAge: Math.floor(this.rng.range(5200, 8200)),
      foodThreshold: this.rng.range(0.004, 0.022),
      digThreshold: this.rng.range(0.12, 0.92),
      broodThreshold: this.rng.range(0.15, 0.95),
      wanderNoise: this.config.exploreNoise * this.rng.range(0.75, 1.35),
      uTurnTicks: 0,
      state: 'exploring',
      lastSensor: null,
      lastAction: null,
    };

    this.ants.push(ant);
    return ant;
  }

  spawnBroodNearQueen(stage: BroodEntity['stage'] = 'egg'): BroodEntity {
    const a = this.rng.range(0, Math.PI * 2);
    const d = this.rng.range(2.2, this.nestRadius * 0.65);
    const item: BroodEntity = {
      id: this.nextBroodId++,
      x: this.queen.x + Math.cos(a) * d,
      y: this.queen.y + Math.sin(a) * d,
      stage,
      age: 0,
      fedProgress: stage === 'pupa' ? 3 : 0,
      hunger: stage === 'larva' ? this.rng.range(0.55, 0.85) : 0,
    };
    this.brood.push(item);
    return item;
  }

  /**
   * Spawns a predatory beetle intruder at walkable world coordinates (x, y).
   */
  spawnIntruder(x: number, y: number): IntruderEntity | null {
    if (this.grid.isSolid(x, y)) return null;
    if (this.intruders.length >= 12) return null;
    const intruder: IntruderEntity = {
      id: this.nextIntruderId++,
      x,
      y,
      angle: this.rng.range(0, Math.PI * 2),
      hp: 26,
      maxHp: 26,
      attackCooldown: 0,
    };
    this.intruders.push(intruder);
    return intruder;
  }

  /**
   * Advances the entire biological simulation by 1 deterministic fixed tick.
   */
  tick(): void {
    this.tickCount++;
    this.recentAlarmMemory *= 0.996;
    this.rebuildSpatialHash();

    // 1. Queen & Brood lifecycle
    this.stepQueenAndBrood();

    // 2. Predatory intruders
    this.stepIntruders();

    // 3. Autonomous ants
    const maxTurn = this.config.maxTurnRate;
    const baseSpeed = this.config.antSpeed;
    const digReach = this.config.antennaReach * 0.88;

    for (let i = this.ants.length - 1; i >= 0; i--) {
      const ant = this.ants[i];
      const neighbor = this.spatialHash.findNearestNeighbor(ant, 2.3);
      const nearIntruder = this.findNearestIntruder(ant.x, ant.y, 3.2);
      const sensor = this.buildSensorInput(ant, neighbor, nearIntruder);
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

      // Local effector: attack adjacent intruder
      if (action.attack && nearIntruder) {
        const dmg = ant.caste === 'soldier' ? 2.4 : 0.65;
        nearIntruder.hp -= dmg;
        this.recentAlarmMemory = Math.min(1, this.recentAlarmMemory + 0.08);
      }

      // Local effector: feed hungry larva underfoot
      if (action.feedBrood) {
        const larva = this.findHungryLarvaNear(ant.x, ant.y, 2.6);
        if (larva) {
          larva.fedProgress += 1;
          larva.hunger = Math.max(0, larva.hunger - 0.55);
          if (ant.cargo === 'food') {
            ant.cargo = 'none';
            ant.carryingFood = false;
            larva.fedProgress += 1;
          } else {
            ant.energy = Math.max(0.2, ant.energy - 0.14);
          }
        }
      }

      // Local effector: excavate dirt directly ahead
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

      // Local effector: locomotion
      const speedFactor = Math.max(0, Math.min(1.4, action.speedFactor));
      const casteSpeedMod = ant.caste === 'soldier' ? 1.06 : 1.0;
      const stepDist = baseSpeed * speedFactor * casteSpeedMod;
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
            this.queen.energy = Math.min(1, this.queen.energy + 0.08);
            ant.stepsSinceNest = 0;
          } else {
            this.grid.dropFoodAt(ant.x, ant.y);
          }
        } else {
          this.grid.dropDebrisAt(ant.x, ant.y);
        }
        ant.cargo = 'none';
        ant.carryingFood = false;
      }

      // Local effector: pheromone secretion
      if (action.emitChannel && action.emitAmount > 0) {
        this.grid.depositPheromone(action.emitChannel, ant.x, ant.y, action.emitAmount);
        if (action.emitChannel === 'alarm') {
          this.recentAlarmMemory = Math.min(1, this.recentAlarmMemory + 0.04);
        }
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

      // Update internal proprioception
      if (this.grid.isNest(ant.x, ant.y)) {
        ant.stepsSinceNest = 0;
        ant.energy = Math.min(1, ant.energy + 0.008);
        ant.hp = Math.min(ant.maxHp, ant.hp + 0.02);
      } else {
        ant.stepsSinceNest++;
        ant.energy = Math.max(0.12, ant.energy - 0.00032 * (0.5 + speedFactor * 0.5));
      }

      ant.stepsSinceFood =
        ant.cargo === 'food' ? ant.stepsSinceFood + 1 : Math.min(9999, ant.stepsSinceFood + 1);
      ant.stepsSinceDig =
        ant.cargo === 'dirt' || ant.cargo === 'debris'
          ? ant.stepsSinceDig + 1
          : Math.min(9999, ant.stepsSinceDig + 1);

      // Combat mortality or natural senescence -> drops a refuse/corpse grain
      const diedFromCombat = ant.hp <= 0;
      const diedFromAge = ant.age >= ant.maxAge && this.ants.length > 35;
      if (diedFromCombat || diedFromAge) {
        if (ant.cargo === 'food') {
          this.grid.dropFoodAt(ant.x, ant.y);
        }
        this.grid.dropDebrisAt(ant.x, ant.y);
        this.ants.splice(i, 1);
      }
    }

    // 4. Clean up defeated intruders -> become rich food caches!
    for (let i = this.intruders.length - 1; i >= 0; i--) {
      const intr = this.intruders[i];
      if (intr.hp <= 0) {
        this.intrudersDefeated++;
        this.grid.paintCircleFood(intr.x, intr.y, 2.4, 6);
        this.intruders.splice(i, 1);
      }
    }

    // 5. Advance pheromone diffusion & evaporation
    this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);
  }

  private stepQueenAndBrood(): void {
    // Queen gently turns in the heart of the nest and radiates strong HOME odor
    this.queen.angle = this.wrapAngle(this.queen.angle + (this.rng.next() - 0.5) * 0.06);
    this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.5);

    if (this.queen.energy < 0.85 && this.colonyFood >= 1) {
      this.colonyFood -= 1;
      this.queen.energy = Math.min(1, this.queen.energy + 0.35);
    }

    if (this.queen.layCooldown > 0) {
      this.queen.layCooldown--;
    } else if (
      this.queen.energy >= 0.45 &&
      this.colonyFood >= this.config.eggFoodCost &&
      this.ants.length + this.brood.length < this.config.maxAnts &&
      this.brood.length < 48
    ) {
      this.colonyFood -= this.config.eggFoodCost;
      this.queen.energy = Math.max(0.25, this.queen.energy - 0.12);
      this.queen.layCooldown = 52;
      this.queen.eggsLaid++;
      this.spawnBroodNearQueen('egg');
    }

    // Advance brood metamorphosis
    for (let i = this.brood.length - 1; i >= 0; i--) {
      const b = this.brood[i];
      b.age++;

      if (b.stage === 'egg') {
        if (b.age >= 110) {
          b.stage = 'larva';
          b.age = 0;
          b.hunger = 0.65;
          b.fedProgress = 0;
        }
      } else if (b.stage === 'larva') {
        b.hunger = Math.min(1, b.hunger + 0.0045);
        if (b.hunger > 0.25) {
          this.grid.depositPheromone('brood', b.x, b.y, 0.38 * b.hunger);
        }
        if (b.fedProgress >= 3) {
          b.stage = 'pupa';
          b.age = 0;
          b.hunger = 0;
        }
      } else if (b.stage === 'pupa') {
        if (b.age >= 135) {
          this.brood.splice(i, 1);
          const hatched = this.spawnAntAtNest();
          if (hatched) {
            this.hatchedCount++;
          }
        }
      }
    }
  }

  private stepIntruders(): void {
    for (let i = 0; i < this.intruders.length; i++) {
      const intr = this.intruders[i];
      if (intr.attackCooldown > 0) intr.attackCooldown--;

      // Intruder wanders organically, loosely drawn to HOME/FOOD odor like a raiding beetle
      const leftHome = this.grid.samplePheromoneSmooth(
        'home',
        intr.x + Math.cos(intr.angle - 0.5) * 4,
        intr.y + Math.sin(intr.angle - 0.5) * 4,
      );
      const rightHome = this.grid.samplePheromoneSmooth(
        'home',
        intr.x + Math.cos(intr.angle + 0.5) * 4,
        intr.y + Math.sin(intr.angle + 0.5) * 4,
      );

      let turn = (this.rng.next() - 0.5) * 0.28;
      if (rightHome > leftHome + 0.015) turn += 0.14;
      else if (leftHome > rightHome + 0.015) turn -= 0.14;

      intr.angle = this.wrapAngle(intr.angle + turn);
      const nx = intr.x + Math.cos(intr.angle) * 0.34;
      const ny = intr.y + Math.sin(intr.angle) * 0.34;
      if (!this.grid.isSolid(nx, ny)) {
        intr.x = nx;
        intr.y = ny;
      } else {
        intr.angle = this.wrapAngle(intr.angle + (this.rng.next() < 0.5 ? 1.2 : -1.2));
      }

      // Fight back against nearby ants on cooldown
      if (intr.attackCooldown === 0) {
        const victim = this.spatialHash.findNearestToPoint(intr.x, intr.y, 2.5);
        if (victim) {
          victim.hp -= 3.5;
          intr.attackCooldown = 14;
        }
      }
    }
  }

  private findNearestIntruder(x: number, y: number, radius: number): IntruderEntity | null {
    if (this.intruders.length === 0) return null;
    const r2 = radius * radius;
    let best: IntruderEntity | null = null;
    let bestSq = r2;
    for (let i = 0; i < this.intruders.length; i++) {
      const intr = this.intruders[i];
      const dx = intr.x - x;
      const dy = intr.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestSq) {
        bestSq = d2;
        best = intr;
      }
    }
    return best;
  }

  private findHungryLarvaNear(x: number, y: number, radius: number): BroodEntity | null {
    const r2 = radius * radius;
    for (let i = 0; i < this.brood.length; i++) {
      const b = this.brood[i];
      if (b.stage !== 'larva' || b.hunger < 0.25) continue;
      const dx = b.x - x;
      const dy = b.y - y;
      if (dx * dx + dy * dy <= r2) return b;
    }
    return null;
  }

  private hasBroodNear(x: number, y: number, radius: number): boolean {
    const r2 = radius * radius;
    for (let i = 0; i < this.brood.length; i++) {
      const b = this.brood[i];
      if (b.stage !== 'larva' || b.hunger < 0.25) continue;
      const dx = b.x - x;
      const dy = b.y - y;
      if (dx * dx + dy * dy <= r2) return true;
    }
    return false;
  }

  /**
   * Constructs the strictly local `SensorInput` for a single ant.
   */
  buildSensorInput(
    ant: AntAgent,
    neighbor: AntAgent | null,
    nearIntruder: IntruderEntity | null,
  ): SensorInput {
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
      brood: this.grid.samplePheromone('brood', ant.x, ant.y),
      hasFood: this.grid.getFoodAt(ant.x, ant.y) >= 1,
      hasDebris: this.grid.getDebrisAt(ant.x, ant.y) >= 1,
      hasHungryBrood: this.hasBroodNear(ant.x, ant.y, 2.4),
      isNest: this.grid.isNest(ant.x, ant.y),
      openNeighbors: this.grid.countOpenNeighbors(ant.x, ant.y),
    };

    const contact = neighbor
      ? {
          touchedAnt: true,
          touchedIntruder: nearIntruder !== null,
          otherCarryingFood: neighbor.cargo === 'food',
          otherCargo: neighbor.cargo,
          otherEnergy: neighbor.energy,
          otherState: neighbor.state,
        }
      : {
          touchedAnt: false,
          touchedIntruder: nearIntruder !== null,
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
        caste: ant.caste,
        hp: ant.hp / ant.maxHp,
        energy: ant.energy,
        cargo: ant.cargo,
        carryingFood: ant.cargo === 'food',
        stepsSinceNest: ant.stepsSinceNest,
        stepsSinceFood: ant.stepsSinceFood,
        stepsSinceDig: ant.stepsSinceDig,
        age: ant.age,
        foodThreshold: ant.foodThreshold,
        digThreshold: ant.digThreshold,
        broodThreshold: ant.broodThreshold,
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
    let workerCount = 0;
    let soldierCount = 0;
    let carryingCount = 0;
    let exploringCount = 0;
    let followingCount = 0;
    let returningCount = 0;
    let diggingCount = 0;
    let carryingDirtCount = 0;
    let nursingCount = 0;
    let defendingCount = 0;
    let alarmedCount = 0;

    for (let i = 0; i < this.ants.length; i++) {
      const ant = this.ants[i];
      if (ant.caste === 'soldier') soldierCount++;
      else workerCount++;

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
        case 'nursing':
          nursingCount++;
          break;
        case 'defending':
          defendingCount++;
          break;
        case 'alarmed':
          alarmedCount++;
          break;
      }
    }

    let eggCount = 0;
    let larvaCount = 0;
    let pupaCount = 0;
    for (let i = 0; i < this.brood.length; i++) {
      const s = this.brood[i].stage;
      if (s === 'egg') eggCount++;
      else if (s === 'larva') larvaCount++;
      else pupaCount++;
    }

    return {
      tick: this.tickCount,
      antCount: this.ants.length,
      workerCount,
      soldierCount,
      broodCount: this.brood.length,
      eggCount,
      larvaCount,
      pupaCount,
      hatchedCount: this.hatchedCount,
      intruderCount: this.intruders.length,
      intrudersDefeated: this.intrudersDefeated,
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
      nursingCount,
      defendingCount,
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
        brood: 0,
        blocked: true,
        isDirt,
        hasFood: false,
        hasDebris: false,
        hasBrood: false,
        hasIntruder: false,
        isNest: false,
      };
    }

    return {
      home: this.grid.samplePheromoneSmooth('home', x, y),
      food: this.grid.samplePheromoneSmooth('food', x, y),
      alarm: this.grid.samplePheromoneSmooth('alarm', x, y),
      dig: this.grid.samplePheromoneSmooth('dig', x, y),
      brood: this.grid.samplePheromoneSmooth('brood', x, y),
      blocked: false,
      isDirt: false,
      hasFood: this.grid.getFoodAt(x, y) >= 1,
      hasDebris: this.grid.getDebrisAt(x, y) >= 1,
      hasBrood: this.hasBroodNear(x, y, 2.2),
      hasIntruder: this.findNearestIntruder(x, y, 3.0) !== null,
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
