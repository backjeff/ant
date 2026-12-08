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
 * Headless biological ant colony simulation engine (v0.6 — Messor barbarus).
 *
 * Includes:
 * - Pre-built labyrinth formicarium with physical microclimate gradients
 *   (humidity, temperature, light) and ZERO hardcoded room labels.
 * - Mobile Queen self-selecting her royal chamber via local humidity/darkness/quorum.
 * - Brood thermal & humidity translocation (eggs/larvae -> humid; pupae -> warm/drier).
 * - Dry granary seed storage, wet-seed evacuation/spoilage, seed milling + husks,
 *   drinking water hydration, and necrophoresis/trash export to the bright Outworld.
 * - Full legacy support for excavatable subterranean colonies, castes, and intruders.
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
  seedsMilled = 0;
  totalDelivered = 0;
  cellsDug = 0;
  hatchedCount = 0;
  broodMoved = 0;
  trashExported = 0;
  intrudersDefeated = 0;
  trophallaxisEvents = 0;
  starvedCount = 0;
  dehydratedCount = 0;
  broodStarvedCount = 0;
  totalDeaths = 0;
  recentAlarmMemory = 0;
  nestX: number;
  nestY: number;
  nestRadius = 8.5;
  currentPreset: PresetId = 'messor_formicarium';

  constructor(
    config: Partial<WorldConfig> = {},
    brain: AntBrain = new BiologicalBrain(),
    initialPreset: PresetId = 'messor_formicarium',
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
      hydration: 1,
      alive: true,
      layCooldown: 30,
      eggsLaid: 0,
      isRelocating: false,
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
    this.colonyFood = preset === 'messor_formicarium' ? 0 : 8;
    this.seedsMilled = 0;
    this.totalDelivered = 0;
    this.cellsDug = 0;
    this.hatchedCount = 0;
    this.broodMoved = 0;
    this.trashExported = 0;
    this.intrudersDefeated = 0;
    this.trophallaxisEvents = 0;
    this.starvedCount = 0;
    this.dehydratedCount = 0;
    this.broodStarvedCount = 0;
    this.totalDeaths = 0;
    this.recentAlarmMemory = 0;
    this.nestRadius = 8.5;

    const w = this.config.width;
    const h = this.config.height;

    if (preset === 'messor_formicarium') {
      this.buildMessorFormicariumPreset(w, h);
    } else if (preset === 'subterranean_colony') {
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

    // Place the Queen at the starting chamber
    this.queen = {
      x: this.nestX,
      y: this.nestY,
      angle: preset === 'messor_formicarium' ? Math.PI : this.rng.range(0, Math.PI * 2),
      energy: 0.95,
      hydration: 0.95,
      alive: true,
      layCooldown: 40,
      eggsLaid: 0,
      isRelocating: preset === 'messor_formicarium',
    };

    // Starter brood (eggs, hungry larvae, pupae)
    for (let i = 0; i < 4; i++) this.spawnBroodNearQueen('egg');
    for (let i = 0; i < 5; i++) this.spawnBroodNearQueen('larva');
    for (let i = 0; i < 4; i++) this.spawnBroodNearQueen('pupa');

    // Warm up initial HOME pheromone around starting nest/queen
    if (preset === 'messor_formicarium') {
      this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.9);
    }
    for (let i = 0; i < 35; i++) {
      if (preset === 'messor_formicarium') {
        this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.7);
      }
      this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);
    }

    for (let i = 0; i < this.config.initialAnts; i++) {
      const caste: AntCaste = this.rng.next() < 0.16 ? 'soldier' : 'worker';
      this.spawnAntAtNest(caste);
    }
    this.rebuildSpatialHash();
  }

  /**
   * Builds a realistic pre-carved Ytong/acrylic formicarium labyrinth (left)
   * connected by a narrow tube to a bright dry Outworld foraging arena (right).
   *
   * ZERO hardcoded Terrain.Nest tiles or chamber tags exist: the Messor barbarus
   * colony organically selects where to house the Queen, eggs/larvae, pupae,
   * dry seed granaries, drinking water trips, and outworld refuse middens
   * purely from local humidity, temperature, light, and pheromone cues.
   */
  private buildMessorFormicariumPreset(w: number, h: number): void {
    // 1. Solid carved plaster/acrylic formicarium block on the left (x: 2..140)
    this.grid.paintRectTerrain(1, 1, 141, h - 2, Terrain.Wall);

    // 2. Carve 7 interconnected organic chambers + entrance vestibule (all pure Floor!)
    const chambers = [
      { x: 26, y: 98, rx: 16, ry: 15 }, // Deep bottom-left (near hydration sponge -> dark & humid)
      { x: 28, y: 52, rx: 14, ry: 13 }, // Mid-left (humid nursery candidate)
      { x: 66, y: 26, rx: 16, ry: 12 }, // Top-mid (near heat cable -> dark & warm incubator)
      { x: 68, y: 68, rx: 14, ry: 12 }, // Central crossroads chamber
      { x: 72, y: 106, rx: 15, ry: 11 }, // Bottom-mid transition chamber
      { x: 114, y: 34, rx: 15, ry: 13 }, // Upper-right (dark & dry granary candidate)
      { x: 114, y: 98, rx: 15, ry: 13 }, // Lower-right (dark & dry granary candidate)
      { x: 119, y: 66, rx: 11, ry: 9 }, // Entrance vestibule
    ];

    for (const c of chambers) {
      this.carveOval(c.x, c.y, c.rx, c.ry);
    }

    // 3. Carve smooth labyrinth corridors connecting chambers + single entrance tube to Outworld
    const links: Array<[number, number, number, number, number]> = [
      [126, 66, 150, 66, 3.0], // Narrow entrance tube to bright Outworld
      [119, 66, 114, 34, 3.0], // Vestibule <-> Upper-right dry chamber
      [119, 66, 114, 98, 3.0], // Vestibule <-> Lower-right dry chamber
      [119, 66, 68, 68, 3.2], // Vestibule <-> Central hub
      [114, 34, 66, 26, 3.0], // Upper-right <-> Warm top incubator
      [66, 26, 68, 68, 3.0], // Warm incubator <-> Central hub
      [66, 26, 28, 52, 3.0], // Warm incubator <-> Mid-left chamber
      [68, 68, 28, 52, 3.2], // Central hub <-> Mid-left chamber
      [68, 68, 72, 106, 3.0], // Central hub <-> Bottom-mid chamber
      [28, 52, 26, 98, 3.4], // Mid-left <-> Deep humid chamber
      [72, 106, 26, 98, 3.2], // Bottom-mid <-> Deep humid chamber
      [72, 106, 114, 98, 3.0], // Bottom-mid <-> Lower-right dry chamber
    ];

    for (const [x0, y0, x1, y1, r] of links) {
      this.carveCorridor(x0, y0, x1, y1, r);
    }

    // 4. Physical microclimate emitters (Ytong moisture sponge, heat cable, bright Outworld lamp)
    this.grid.hasMicroclimate = true;
    this.grid.ambientHumidity = 0.2;
    this.grid.ambientTemp = 0.28; // ~23.4°C ambient
    this.grid.ambientLight = 0.08; // Covered acrylic/red-filter dark interior
    this.grid.humidity.fill(0.2);
    this.grid.temperature.fill(0.28);
    this.grid.light.fill(0.08);

    // Hydration sponge embedded in left wall next to Chamber A/B
    this.grid.paintCircleHumiditySource(8, 98, 14, 1.0);
    this.grid.paintCircleHumiditySource(10, 74, 9, 0.92);

    // Gentle heat mat/cable embedded in top wall above Chamber C (~29-31°C)
    this.grid.paintCircleHeatSource(66, 6, 13, 1.0);
    this.grid.paintCircleHeatSource(66, 14, 8, 0.92);

    // Bright daylight Outworld (x: 145..w-2) + subtle light spill at entrance tube
    for (let y = 1; y < h - 1; y++) {
      for (let x = 145; x < w - 1; x++) {
        this.grid.lightSource[y * w + x] = 0.96;
      }
    }
    for (let y = 63; y <= 69; y++) {
      for (let x = 132; x <= 144; x++) {
        const frac = (x - 131) / 14;
        this.grid.lightSource[y * w + x] = 0.24 + frac * 0.48;
      }
    }

    // Establish steady-state physical humidity, temperature, and light gradients on frame 0
    this.grid.stepMicroclimate(320, false);

    // 5. Outworld seed dishes (harvestable food) & drinking water tube
    this.grid.paintCircleFood(172, 34, 8.5, 9);
    this.grid.paintCircleFood(174, 98, 8.5, 9);
    this.grid.paintCircleWater(182, 66, 4.6);

    // 6. Start the newly introduced colony in the entrance vestibule (NOT in the humid chamber!)
    //    Watch them explore and organically relocate Queen, eggs/larvae, pupae, seeds & trash!
    this.nestX = 117;
    this.nestY = 66;
    this.nestRadius = 7.2;
  }

  private carveOval(cx: number, cy: number, rx: number, ry: number): void {
    const minX = Math.max(3, Math.floor(cx - rx));
    const maxX = Math.min(this.config.width - 3, Math.ceil(cx + rx));
    const minY = Math.max(3, Math.floor(cy - ry));
    const maxY = Math.min(this.config.height - 3, Math.ceil(cy + ry));
    const invRx2 = 1 / (rx * rx);
    const invRy2 = 1 / (ry * ry);

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx * invRx2 + dy * dy * invRy2 <= 1) {
          this.grid.setCellTerrain(x, y, Terrain.Floor);
        }
      }
    }
  }

  private carveCorridor(x0: number, y0: number, x1: number, y1: number, radius: number): void {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(2, Math.ceil(dist * 1.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      this.grid.paintCircleTerrain(cx, cy, radius, Terrain.Floor);
    }
  }

  spawnAntAtNest(casteOverride?: AntCaste, spawnX?: number, spawnY?: number): AntAgent | null {
    if (this.ants.length >= this.config.maxAnts) return null;
    const baseX = spawnX ?? this.queen.x;
    const baseY = spawnY ?? this.queen.y;

    let x = baseX;
    let y = baseY;
    for (let tries = 0; tries < 8; tries++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const dist = this.rng.range(1.0, Math.min(6.0, this.nestRadius * 0.72));
      const tx = baseX + Math.cos(angle) * dist;
      const ty = baseY + Math.sin(angle) * dist;
      if (!this.grid.isSolid(tx, ty)) {
        x = tx;
        y = ty;
        break;
      }
    }

    // Adaptive soldier ratio: rises when colony recently experienced alarm
    const soldierProb = this.recentAlarmMemory > 0.2 ? 0.36 : 0.16;
    const caste: AntCaste = casteOverride ?? (this.rng.next() < soldierProb ? 'soldier' : 'worker');
    const maxHp = caste === 'soldier' ? 28 : 11;
    // Biological realism: ~14% of workers act as natural scouts patrolling outside without a trail
    const isScout = caste === 'worker' && this.rng.next() < 0.14;

    const ant: AntAgent = {
      id: this.nextAntId++,
      caste,
      isScout,
      x,
      y,
      angle: this.rng.range(0, Math.PI * 2),
      hp: maxHp,
      maxHp,
      energy: this.rng.range(0.78, 1.0),
      hydration: this.rng.range(0.76, 1.0),
      forageExcitement: 0,
      recruitThreshold: this.rng.range(0.24, 0.72),
      cargo: 'none',
      carryingFood: false,
      carriedBrood: null,
      stepsSinceNest: 0,
      stepsSinceFood: 9999,
      stepsSinceDig: 9999,
      age: 0,
      maxAge: Math.floor(this.rng.range(9500, 15500)),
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
    let bx = this.queen.x;
    let by = this.queen.y;
    for (let tries = 0; tries < 8; tries++) {
      const a = this.rng.range(0, Math.PI * 2);
      const d = this.rng.range(1.8, Math.min(5.2, this.nestRadius * 0.65));
      const tx = this.queen.x + Math.cos(a) * d;
      const ty = this.queen.y + Math.sin(a) * d;
      if (!this.grid.isSolid(tx, ty)) {
        bx = tx;
        by = ty;
        break;
      }
    }
    const item: BroodEntity = {
      id: this.nextBroodId++,
      x: bx,
      y: by,
      stage,
      age: 0,
      fedProgress: stage === 'pupa' ? 3 : 0,
      hunger: stage === 'larva' ? this.rng.range(0.55, 0.85) : 0,
      starveTicks: 0,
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

    // 1. Queen & Brood lifecycle (including autonomous chamber selection in microclimate mode)
    this.stepQueenAndBrood();

    // 2. Predatory intruders
    this.stepIntruders();

    // 3. Autonomous ants
    const maxTurn = this.config.maxTurnRate;
    const baseSpeed = this.config.antSpeed;
    const digReach = this.config.antennaReach * 0.88;
    const hasMicro = this.grid.hasMicroclimate;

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

      // Local effector: drink water (from Outworld test tube OR damp hydration-sponge condensation >= 70% RH!)
      if (action.drinkWater) {
        if (this.grid.hasWaterAt(ant.x, ant.y)) {
          ant.hydration = Math.min(1, ant.hydration + 0.42);
        } else if (hasMicro && this.grid.sampleHumidity(ant.x, ant.y) >= 0.7) {
          ant.hydration = Math.min(1, ant.hydration + 0.14);
        }
      }

      // Local effector: feed hungry larva underfoot (spends nurse's own energy or carried food)
      if (action.feedBrood) {
        const larva = this.findHungryLarvaNear(ant.x, ant.y, 2.6);
        if (larva) {
          if (ant.cargo === 'food') {
            ant.cargo = 'none';
            ant.carryingFood = false;
            larva.fedProgress += 2;
            larva.hunger = Math.max(0, larva.hunger - 0.75);
            larva.starveTicks = 0;
          } else if (ant.energy > 0.2) {
            ant.energy = Math.max(0, ant.energy - 0.08);
            larva.fedProgress += 1;
            larva.hunger = Math.max(0, larva.hunger - 0.7);
            larva.starveTicks = 0;
          }
        }
      }

      // Local effector: physically feed & hydrate the Queen mouth-to-mouth when right beside her
      if (action.feedQueen && this.queen.alive) {
        const qDist = Math.hypot(ant.x - this.queen.x, ant.y - this.queen.y);
        if (qDist < 5.5) {
          let fedQueen = false;
          if (ant.cargo === 'food') {
            ant.cargo = 'none';
            ant.carryingFood = false;
            this.queen.energy = Math.min(1, this.queen.energy + 0.38);
            this.totalDelivered += 1;
            fedQueen = true;
          } else if (ant.energy > 0.34 && this.queen.energy < 0.94) {
            const transfer = Math.min(0.26, (ant.energy - 0.24) * 0.55, 1 - this.queen.energy);
            if (transfer > 0.02) {
              ant.energy -= transfer;
              this.queen.energy = Math.min(1, this.queen.energy + transfer * 1.2);
              fedQueen = true;
            }
          }
          if (hasMicro && ant.hydration > 0.44 && this.queen.hydration < 0.92) {
            const hTransfer = Math.min(0.24, (ant.hydration - 0.32) * 0.55, 1 - this.queen.hydration);
            if (hTransfer > 0.02) {
              ant.hydration -= hTransfer;
              this.queen.hydration = Math.min(1, this.queen.hydration + hTransfer);
              fedQueen = true;
            }
          }
          if (fedQueen) {
            this.trophallaxisEvents++;
          }
        }
      }

      // Local effector: physically eat/mill a stored seed at a granary, eat own carried seed if starving, or Nest store
      if (action.eatFood) {
        if (ant.cargo === 'food' && ant.energy < 0.36) {
          ant.cargo = 'none';
          ant.carryingFood = false;
          ant.energy = 1.0;
          this.seedsMilled++;
        } else if (ant.cargo === 'none') {
          if (this.grid.getStoredSeedAt(ant.x, ant.y) >= 1) {
            if (this.grid.takeStoredSeedAt(ant.x, ant.y)) {
              this.seedsMilled++;
              // One whole Messor barbarus seed completely fills the ant's social stomach ("ant bread") for sharing!
              ant.energy = 1.0;
              if (this.rng.next() < 0.38) {
                this.grid.dropDebrisAt(ant.x, ant.y);
              }
            }
          } else if (!hasMicro && this.grid.isNest(ant.x, ant.y) && this.colonyFood >= 0.35) {
            this.colonyFood = Math.max(0, this.colonyFood - 0.35);
            ant.energy = Math.min(1, ant.energy + 0.78);
          } else if (ant.energy < 0.36 && this.grid.takeFoodAt(ant.x, ant.y)) {
            ant.energy = Math.min(1, ant.energy + 0.75);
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

      // Local effector: pickup food / stored seed / brood / debris, store seed, or drop cargo
      if (action.pickupFood && ant.cargo === 'none') {
        if (this.grid.takeFoodAt(ant.x, ant.y)) {
          ant.cargo = 'food';
          ant.carryingFood = true;
          ant.stepsSinceFood = 0;
          ant.forageExcitement = 1.0;
        }
      } else if (action.pickupStoredSeed && ant.cargo === 'none') {
        if (this.grid.takeStoredSeedAt(ant.x, ant.y)) {
          ant.cargo = 'food';
          ant.carryingFood = true;
          ant.stepsSinceFood = 0;
        }
      } else if (action.pickupBrood && ant.cargo === 'none') {
        const picked = this.takeMisplacedBroodNear(ant.x, ant.y, 2.8);
        if (picked) {
          ant.carriedBrood = picked;
          ant.cargo = picked.stage;
          ant.carryingFood = false;
          ant.stepsSinceDig = 0;
        }
      } else if (action.pickupDebris && ant.cargo === 'none') {
        if (this.grid.takeDebrisAt(ant.x, ant.y)) {
          ant.cargo = 'debris';
          ant.carryingFood = false;
          ant.stepsSinceDig = 0;
        }
      } else if (action.storeSeed && ant.cargo === 'food') {
        if (this.grid.storeSeedAt(ant.x, ant.y)) {
          this.totalDelivered += 1;
          ant.forageExcitement = Math.max(0.85, ant.forageExcitement);
          ant.stepsSinceNest = 0;
          ant.cargo = 'none';
          ant.carryingFood = false;
        }
      } else if (action.dropCargo && ant.cargo !== 'none') {
        if (ant.carriedBrood) {
          ant.carriedBrood.x = ant.x;
          ant.carriedBrood.y = ant.y;
          this.brood.push(ant.carriedBrood);
          ant.carriedBrood = null;
          this.broodMoved++;
        } else if (ant.cargo === 'food') {
          if (this.grid.isNest(ant.x, ant.y)) {
            this.colonyFood += 1;
            this.totalDelivered += 1;
            ant.stepsSinceNest = 0;
          } else {
            this.grid.dropFoodAt(ant.x, ant.y);
          }
        } else {
          if (this.grid.dropDebrisAt(ant.x, ant.y) && hasMicro && this.grid.sampleLight(ant.x, ant.y) > 0.52) {
            this.trashExported++;
          }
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

      // Local effector: Deborah Gordon encounter-based recruitment (antennal motor display)
      if (action.exciteNeighbors && neighbor && neighbor.caste === 'worker') {
        if (ant.cargo === 'food') {
          neighbor.forageExcitement = Math.min(1, neighbor.forageExcitement + 0.52);
        } else if (ant.forageExcitement > neighbor.forageExcitement + 0.12) {
          neighbor.forageExcitement = Math.min(1, neighbor.forageExcitement + 0.26);
        }
      }

      // Local effector: mouth-to-mouth trophallaxis (real social-stomach energy & water sharing)
      if (action.shareEnergy && neighbor) {
        let shared = false;
        if (ant.energy > 0.44 && neighbor.energy < ant.energy - 0.1) {
          const transfer = Math.min(0.24, (ant.energy - neighbor.energy) * 0.48);
          if (transfer > 0.02) {
            ant.energy -= transfer;
            neighbor.energy = Math.min(1, neighbor.energy + transfer);
            shared = true;
          }
        }
        if (ant.hydration > 0.48 && neighbor.hydration < ant.hydration - 0.12) {
          const hTransfer = Math.min(0.22, (ant.hydration - neighbor.hydration) * 0.45);
          if (hTransfer > 0.02) {
            ant.hydration -= hTransfer;
            neighbor.hydration = Math.min(1, neighbor.hydration + hTransfer);
            shared = true;
          }
        }
        if (shared) {
          this.trophallaxisEvents++;
        }
      }

      // Update internal proprioception & TRUE biological metabolism (zero free energy!)
      const nearQueenCore =
        hasMicro &&
        this.queen.alive &&
        Math.hypot(ant.x - this.queen.x, ant.y - this.queen.y) < 10 &&
        this.grid.sampleLight(ant.x, ant.y) < 0.3;

      if (this.grid.isNest(ant.x, ant.y) || nearQueenCore) {
        ant.stepsSinceNest = 0;
        if (ant.energy > 0.45) {
          ant.hp = Math.min(ant.maxHp, ant.hp + 0.015);
        }
      } else {
        ant.stepsSinceNest++;
      }

      // Basal + locomotion energy drain (no artificial floor -> can truly starve to 0!)
      const energyCost =
        ant.state === 'resting'
          ? 0.000075
          : 0.0002 * (0.45 + speedFactor * 0.55);
      ant.energy = Math.max(0, ant.energy - energyCost);

      if (hasMicro) {
        const localHum = this.grid.sampleHumidity(ant.x, ant.y);
        const localFoodTrail = this.grid.samplePheromone('food', ant.x, ant.y);
        const localLight = this.grid.sampleLight(ant.x, ant.y);
        // Resting workers inside dark humid chambers conserve water; active outworld foragers dehydrate faster
        const waterCost =
          ant.state === 'resting'
            ? 0.00005 * Math.max(0.12, 1.1 - localHum)
            : 0.00022 * Math.max(0.18, 1.2 - localHum);
        ant.hydration = Math.max(0, ant.hydration - waterCost);

        // Encounter & chemical recruitment arousal integrator (decays cleanly when food runs out)
        if (ant.cargo === 'food') {
          ant.forageExcitement = Math.max(0.9, ant.forageExcitement);
        } else if (localFoodTrail > 0.035) {
          ant.forageExcitement = Math.min(1, ant.forageExcitement + 0.045);
        } else if (localLight > 0.52) {
          // Empty-handed out in bright Outworld with no food trail -> excitement fades faster so reserve returns inside
          ant.forageExcitement *= 0.988;
        } else {
          ant.forageExcitement *= 0.9965;
        }
        if (ant.forageExcitement < 0.002) ant.forageExcitement = 0;
      }

      ant.stepsSinceFood =
        ant.cargo === 'food' ? ant.stepsSinceFood + 1 : Math.min(9999, ant.stepsSinceFood + 1);
      ant.stepsSinceDig =
        ant.cargo === 'dirt' ||
        ant.cargo === 'debris' ||
        ant.cargo === 'egg' ||
        ant.cargo === 'larva' ||
        ant.cargo === 'pupa'
          ? ant.stepsSinceDig + 1
          : Math.min(9999, ant.stepsSinceDig + 1);

      // Real survival mortality: combat, starvation, dehydration, or old age (no immortality floor!)
      const diedFromCombat = ant.hp <= 0;
      const diedFromStarvation = ant.energy <= 0;
      const diedFromDehydration = hasMicro && ant.hydration <= 0;
      const diedFromAge = ant.age >= ant.maxAge;
      if (diedFromCombat || diedFromStarvation || diedFromDehydration || diedFromAge) {
        if (diedFromStarvation) this.starvedCount++;
        else if (diedFromDehydration) this.dehydratedCount++;
        this.totalDeaths++;
        if (ant.carriedBrood) {
          ant.carriedBrood.x = ant.x;
          ant.carriedBrood.y = ant.y;
          this.brood.push(ant.carriedBrood);
          ant.carriedBrood = null;
        } else if (ant.cargo === 'food') {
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

    // 5. Advance pheromone diffusion & evaporation + periodic microclimate relaxation
    this.grid.stepPheromones(this.config.evaporationRate, this.config.diffusionRate);
    if (hasMicro && this.tickCount % 8 === 0) {
      this.grid.stepMicroclimate(1, true);
    }
  }

  private stepQueenAndBrood(): void {
    const hasMicro = this.grid.hasMicroclimate;

    if (this.queen.alive) {
      if (hasMicro) {
        const qHum = this.grid.sampleHumidity(this.queen.x, this.queen.y);
        const qTemp = this.grid.sampleTemperature(this.queen.x, this.queen.y);
        const qLight = this.grid.sampleLight(this.queen.x, this.queen.y);
        const qOpen = this.grid.countOpenNeighbors(this.queen.x, this.queen.y);

        // Messor barbarus Queen seeks dark (< 28% light), humid (>= 56% RH), mild-temp chamber
        const isComfortable = qLight < 0.28 && qHum >= 0.56 && qTemp <= 0.72 && qOpen >= 4;

        if (isComfortable) {
          this.queen.isRelocating = false;
          this.queen.angle = this.wrapAngle(this.queen.angle + (this.rng.next() - 0.5) * 0.05);
          this.nestX = this.queen.x;
          this.nestY = this.queen.y;
          // Radiate strong HOME odor from the dynamically chosen royal chamber
          this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.92);
          this.grid.depositPheromone('home', this.queen.x + 2, this.queen.y, 0.55);
          this.grid.depositPheromone('home', this.queen.x - 2, this.queen.y, 0.55);
          this.grid.depositPheromone('home', this.queen.x, this.queen.y + 2, 0.55);
          this.grid.depositPheromone('home', this.queen.x, this.queen.y - 2, 0.55);
        } else {
          this.queen.isRelocating = true;
          // Brief initial orientation pause (first 55 ticks) so the user clearly sees her depart the vestibule
          if (this.tickCount < 55) {
            this.queen.angle = this.wrapAngle(this.queen.angle + (this.rng.next() - 0.5) * 0.08);
            this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.55);
          } else {
            // Local 7-ray microclimate sensing (no global coordinates!)
            const offsets = [-1.25, -0.78, -0.38, 0, 0.38, 0.78, 1.25];
            const reach = 4.6;
            let bestOffset = 0;
            let bestScore = -1e9;
            let foundOpen = false;

            for (let k = 0; k < offsets.length; k++) {
              const off = offsets[k];
              const sx = this.queen.x + Math.cos(this.queen.angle + off) * reach;
              const sy = this.queen.y + Math.sin(this.queen.angle + off) * reach;
              if (this.grid.isSolid(sx, sy)) continue;
              foundOpen = true;

              const sh = this.grid.sampleHumidity(sx, sy);
              const st = this.grid.sampleTemperature(sx, sy);
              const sl = this.grid.sampleLight(sx, sy);
              const so = this.grid.countOpenNeighbors(sx, sy);

              // Strong attraction uphill on humidity + darkness, avoiding overheating & dead ends
              const forwardMomentum = off === 0 ? 0.012 : 0;
              const score =
                sh * 2.2 +
                (1 - sl) * 1.1 -
                Math.max(0, st - 0.65) * 0.9 +
                so * 0.03 +
                forwardMomentum +
                (this.rng.next() - 0.5) * 0.035;

              if (score > bestScore) {
                bestScore = score;
                bestOffset = off;
              }
            }

            if (foundOpen) {
              this.queen.angle = this.wrapAngle(this.queen.angle + bestOffset * 0.42);
            } else {
              this.queen.angle = this.wrapAngle(this.queen.angle + (this.rng.next() < 0.5 ? 1.4 : -1.4));
            }

            // Smooth, clearly observable royal walk (0.24 cells/tick)
            const nx = this.queen.x + Math.cos(this.queen.angle) * 0.24;
            const ny = this.queen.y + Math.sin(this.queen.angle) * 0.24;
            if (!this.grid.isSolid(nx, ny)) {
              this.queen.x = nx;
              this.queen.y = ny;
              this.nestX = nx;
              this.nestY = ny;
            } else {
              this.queen.angle = this.wrapAngle(this.queen.angle + (this.rng.next() < 0.5 ? 1.15 : -1.15));
            }
            this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.48);
          }
        }

        // True Queen basal metabolism & hydration drain (must be physically fed/hydrated by workers!)
        const qEnergyDrain = this.queen.isRelocating ? 0.00032 : 0.00022;
        this.queen.energy = Math.max(0, this.queen.energy - qEnergyDrain);
        this.queen.hydration = Math.max(
          0,
          this.queen.hydration - 0.00014 * Math.max(0.2, 1.15 - qHum),
        );

        // Hungry/thirsty Queen emits local solicitation pheromone so nurses come feed her!
        if (this.queen.energy < 0.78 || this.queen.hydration < 0.65) {
          const need = Math.max(1 - this.queen.energy, 1 - this.queen.hydration);
          this.grid.depositPheromone('brood', this.queen.x, this.queen.y, 0.42 * need);
        }
      } else {
        // Classic presets: Queen sits inside Terrain.Nest where colonyFood is piled directly beneath her
        this.queen.isRelocating = false;
        this.queen.angle = this.wrapAngle(this.queen.angle + (this.rng.next() - 0.5) * 0.06);
        this.grid.depositPheromone('home', this.queen.x, this.queen.y, 0.5);
        this.queen.energy = Math.max(0, this.queen.energy - 0.0002);
        if (this.queen.energy < 0.82 && this.colonyFood >= 1) {
          this.colonyFood -= 1;
          this.queen.energy = Math.min(1, this.queen.energy + 0.35);
        }
      }

      // Queen death if completely starved or dehydrated!
      if (this.queen.energy <= 0 || (hasMicro && this.queen.hydration <= 0)) {
        this.queen.alive = false;
        this.queen.isRelocating = false;
        this.totalDeaths++;
        if (this.queen.energy <= 0) this.starvedCount++;
        else this.dehydratedCount++;
        this.grid.dropDebrisAt(this.queen.x, this.queen.y);
      } else {
        // Egg laying requires real Queen energy (funded by physical trophallaxis in microclimate!)
        if (this.queen.layCooldown > 0) {
          this.queen.layCooldown--;
        } else if (
          !this.queen.isRelocating &&
          this.ants.length + this.brood.length < this.config.maxAnts &&
          this.brood.length < 64
        ) {
          if (hasMicro) {
            if (this.queen.energy >= 0.48 && this.queen.hydration >= 0.35) {
              this.queen.energy = Math.max(0, this.queen.energy - 0.1);
              this.queen.layCooldown = 28;
              this.queen.eggsLaid++;
              this.spawnBroodNearQueen('egg');
            }
          } else if (this.queen.energy >= 0.45 && this.colonyFood >= this.config.eggFoodCost) {
            this.colonyFood -= this.config.eggFoodCost;
            this.queen.energy = Math.max(0, this.queen.energy - 0.12);
            this.queen.layCooldown = 48;
            this.queen.eggsLaid++;
            this.spawnBroodNearQueen('egg');
          }
        }
      }
    }

    // Advance brood metamorphosis & real larval starvation
    for (let i = this.brood.length - 1; i >= 0; i--) {
      const b = this.brood[i];
      const tempBonus = hasMicro && b.stage === 'pupa'
        ? 0.75 + this.grid.sampleTemperature(b.x, b.y) * 0.9
        : 1;
      b.age += tempBonus;

      if (b.stage === 'egg') {
        if (b.age >= 110) {
          b.stage = 'larva';
          b.age = 0;
          b.hunger = 0.65;
          b.fedProgress = 0;
          b.starveTicks = 0;
        }
      } else if (b.stage === 'larva') {
        b.hunger = Math.min(1, b.hunger + 0.0045);
        if (b.hunger > 0.25) {
          this.grid.depositPheromone('brood', b.x, b.y, 0.38 * b.hunger);
        }
        if (b.hunger >= 0.99) {
          b.starveTicks++;
          if (b.starveTicks >= 750) {
            // Unfed larva starves and dies!
            this.broodStarvedCount++;
            this.totalDeaths++;
            this.grid.dropDebrisAt(b.x, b.y);
            this.brood.splice(i, 1);
            continue;
          }
        }
        if (b.fedProgress >= 3) {
          b.stage = 'pupa';
          b.age = 0;
          b.hunger = 0;
          b.starveTicks = 0;
        }
      } else if (b.stage === 'pupa') {
        if (b.age >= 135) {
          this.brood.splice(i, 1);
          const hatched = this.spawnAntAtNest(undefined, b.x, b.y);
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

  private isBroodMisplaced(b: BroodEntity): boolean {
    if (!this.grid.hasMicroclimate) return false;
    const h = this.grid.sampleHumidity(b.x, b.y);
    const t = this.grid.sampleTemperature(b.x, b.y);
    const l = this.grid.sampleLight(b.x, b.y);
    if (b.stage === 'pupa') {
      return l > 0.30 || t < 0.48 || h > 0.64;
    }
    return l > 0.30 || h < 0.50 || t > 0.76;
  }

  private hasMisplacedBroodNear(x: number, y: number, radius: number): boolean {
    if (!this.grid.hasMicroclimate || this.brood.length === 0) return false;
    const r2 = radius * radius;
    for (let i = 0; i < this.brood.length; i++) {
      const b = this.brood[i];
      const dx = b.x - x;
      const dy = b.y - y;
      if (dx * dx + dy * dy <= r2 && this.isBroodMisplaced(b)) return true;
    }
    return false;
  }

  private takeMisplacedBroodNear(x: number, y: number, radius: number): BroodEntity | null {
    if (!this.grid.hasMicroclimate || this.brood.length === 0) return null;
    const r2 = radius * radius;
    for (let i = 0; i < this.brood.length; i++) {
      const b = this.brood[i];
      const dx = b.x - x;
      const dy = b.y - y;
      if (dx * dx + dy * dy <= r2 && this.isBroodMisplaced(b)) {
        this.brood.splice(i, 1);
        return b;
      }
    }
    return null;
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

    const qDx = ant.x - this.queen.x;
    const qDy = ant.y - this.queen.y;
    const hasHungryQueen =
      this.queen.alive &&
      qDx * qDx + qDy * qDy < 25 &&
      (this.queen.energy < 0.84 || this.queen.hydration < 0.72);

    const underfoot = {
      home: this.grid.samplePheromone('home', ant.x, ant.y),
      food: this.grid.samplePheromone('food', ant.x, ant.y),
      alarm: this.grid.samplePheromone('alarm', ant.x, ant.y),
      dig: this.grid.samplePheromone('dig', ant.x, ant.y),
      brood: this.grid.samplePheromone('brood', ant.x, ant.y),
      humidity: this.grid.sampleHumidity(ant.x, ant.y),
      temperature: this.grid.sampleTemperature(ant.x, ant.y),
      light: this.grid.sampleLight(ant.x, ant.y),
      hasFood: this.grid.getFoodAt(ant.x, ant.y) >= 1,
      hasStoredSeed:
        this.grid.getStoredSeedAt(ant.x, ant.y) >= 1 ||
        (!this.grid.hasMicroclimate && this.grid.isNest(ant.x, ant.y) && this.colonyFood >= 0.35),
      hasWater: this.grid.hasWaterAt(ant.x, ant.y),
      hasDebris: this.grid.getDebrisAt(ant.x, ant.y) >= 1,
      hasHungryBrood: this.hasBroodNear(ant.x, ant.y, 2.4),
      hasMisplacedBrood: this.hasMisplacedBroodNear(ant.x, ant.y, 2.5),
      hasHungryQueen,
      isNest: this.grid.isNest(ant.x, ant.y),
      openNeighbors: this.grid.countOpenNeighbors(ant.x, ant.y),
      chamberSpace: this.grid.countChamberSpace(ant.x, ant.y, 4.2),
    };

    const contact = neighbor
      ? {
          touchedAnt: true,
          touchedIntruder: nearIntruder !== null,
          otherCarryingFood: neighbor.cargo === 'food',
          otherCargo: neighbor.cargo,
          otherEnergy: neighbor.energy,
          otherHydration: neighbor.hydration,
          otherExcitement: neighbor.forageExcitement,
          otherState: neighbor.state,
        }
      : {
          touchedAnt: false,
          touchedIntruder: nearIntruder !== null,
          otherCarryingFood: false,
          otherCargo: 'none' as const,
          otherEnergy: 0,
          otherHydration: 0,
          otherExcitement: 0,
          otherState: null,
        };

    return {
      antennae: { left, center, right },
      underfoot,
      contact,
      internal: {
        caste: ant.caste,
        isScout: ant.isScout,
        hp: ant.hp / ant.maxHp,
        energy: ant.energy,
        hydration: ant.hydration,
        forageExcitement: ant.forageExcitement,
        recruitThreshold: ant.recruitThreshold,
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
    let restingCount = 0;
    let scoutsOutCount = 0;
    let carryingCount = 0;
    let exploringCount = 0;
    let followingCount = 0;
    let returningCount = 0;
    let diggingCount = 0;
    let carryingDirtCount = 0;
    let nursingCount = 0;
    let defendingCount = 0;
    let alarmedCount = 0;
    const hasMicro = this.grid.hasMicroclimate;

    for (let i = 0; i < this.ants.length; i++) {
      const ant = this.ants[i];
      if (ant.caste === 'soldier') soldierCount++;
      else workerCount++;

      if (hasMicro && this.grid.sampleLight(ant.x, ant.y) > 0.48) {
        scoutsOutCount++;
      }

      if (ant.cargo === 'food') carryingCount++;
      switch (ant.state) {
        case 'resting':
          restingCount++;
          break;
        case 'exploring':
        case 'drinking':
        case 'eating':
          exploringCount++;
          break;
        case 'following_food':
          followingCount++;
          break;
        case 'returning_home':
        case 'storing_seed':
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
        case 'moving_brood':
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

    const qHum = this.grid.sampleHumidity(this.queen.x, this.queen.y);
    const qTemp = this.grid.sampleTemperature(this.queen.x, this.queen.y);
    const qLight = this.grid.sampleLight(this.queen.x, this.queen.y);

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
      broodMoved: this.broodMoved,
      intruderCount: this.intruders.length,
      intrudersDefeated: this.intrudersDefeated,
      colonyFood: this.colonyFood,
      storedSeeds: this.grid.totalStoredSeeds(),
      seedsMilled: this.seedsMilled,
      totalDelivered: this.totalDelivered,
      foodRemaining: this.grid.totalFoodRemaining(),
      cellsDug: this.cellsDug,
      debrisCount: this.grid.totalDebrisCount(),
      trashExported: this.trashExported,
      queenHumidity: qHum,
      queenTempC: 20 + qTemp * 12,
      queenLight: qLight,
      queenEnergy: this.queen.energy,
      queenAlive: this.queen.alive,
      queenRelocating: this.queen.isRelocating,
      starvedCount: this.starvedCount,
      dehydratedCount: this.dehydratedCount,
      broodStarvedCount: this.broodStarvedCount,
      totalDeaths: this.totalDeaths,
      restingCount,
      scoutsOutCount,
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
    const humidity = this.grid.sampleHumidity(x, y);
    const temperature = this.grid.sampleTemperature(x, y);
    const light = this.grid.sampleLight(x, y);

    if (blocked) {
      return {
        home: 0,
        food: 0,
        alarm: 0,
        dig: 0,
        brood: 0,
        humidity,
        temperature,
        light,
        blocked: true,
        isDirt,
        hasFood: false,
        hasStoredSeed: false,
        hasWater: false,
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
      humidity,
      temperature,
      light,
      blocked: false,
      isDirt: false,
      hasFood: this.grid.getFoodAt(x, y) >= 1,
      hasStoredSeed: this.grid.getStoredSeedAt(x, y) >= 1,
      hasWater: this.grid.hasWaterAt(x, y),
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
