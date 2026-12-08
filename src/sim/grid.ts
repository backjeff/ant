import { Terrain, type PheromoneChannel, type TerrainKind } from './types.ts';

export interface ExcavationResult {
  readonly dugGrain: boolean;
  readonly cellCleared: boolean;
}

/**
 * 2D Environment Grid storing terrain (floor, rock wall, nest, excavatable dirt),
 * soil compaction, food reserves, loose debris/spoil piles, and five double-buffered
 * pheromone channels (HOME, FOOD, ALARM, DIG, BROOD).
 */
export class EnvironmentGrid {
  readonly width: number;
  readonly height: number;
  readonly size: number;

  readonly terrain: Uint8Array;
  readonly soil: Float32Array;
  readonly food: Float32Array;
  readonly debris: Float32Array;

  home: Float32Array;
  foodPheromone: Float32Array;
  alarm: Float32Array;
  digPheromone: Float32Array;
  broodPheromone: Float32Array;

  private homeScratch: Float32Array;
  private foodPheromoneScratch: Float32Array;
  private alarmScratch: Float32Array;
  private digPheromoneScratch: Float32Array;
  private broodPheromoneScratch: Float32Array;

  /** Cached nest cell indices so nest scent emission is fast and O(nestCells) */
  private nestIndices: number[] = [];
  private alarmActive = false;
  private digActive = false;
  private broodActive = false;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.size = width * height;

    this.terrain = new Uint8Array(this.size);
    this.soil = new Float32Array(this.size);
    this.food = new Float32Array(this.size);
    this.debris = new Float32Array(this.size);

    this.home = new Float32Array(this.size);
    this.foodPheromone = new Float32Array(this.size);
    this.alarm = new Float32Array(this.size);
    this.digPheromone = new Float32Array(this.size);
    this.broodPheromone = new Float32Array(this.size);

    this.homeScratch = new Float32Array(this.size);
    this.foodPheromoneScratch = new Float32Array(this.size);
    this.alarmScratch = new Float32Array(this.size);
    this.digPheromoneScratch = new Float32Array(this.size);
    this.broodPheromoneScratch = new Float32Array(this.size);
  }

  clear(): void {
    this.terrain.fill(Terrain.Floor);
    this.soil.fill(0);
    this.food.fill(0);
    this.debris.fill(0);
    this.home.fill(0);
    this.foodPheromone.fill(0);
    this.alarm.fill(0);
    this.digPheromone.fill(0);
    this.broodPheromone.fill(0);
    this.homeScratch.fill(0);
    this.foodPheromoneScratch.fill(0);
    this.alarmScratch.fill(0);
    this.digPheromoneScratch.fill(0);
    this.broodPheromoneScratch.fill(0);
    this.nestIndices.length = 0;
    this.alarmActive = false;
    this.digActive = false;
    this.broodActive = false;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  index(gx: number, gy: number): number {
    return gy * this.width + gx;
  }

  isSolid(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) {
      return true;
    }
    const t = this.terrain[gy * this.width + gx];
    return t === Terrain.Wall || t === Terrain.Dirt;
  }

  isWall(x: number, y: number): boolean {
    return this.isSolid(x, y);
  }

  isDirt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) {
      return false;
    }
    return this.terrain[gy * this.width + gx] === Terrain.Dirt;
  }

  isNest(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    return this.terrain[gy * this.width + gx] === Terrain.Nest;
  }

  countOpenNeighbors(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) return 0;
    const w = this.width;
    const idx = gy * w + gx;
    let count = 0;
    const t = this.terrain;
    if (t[idx - 1] === Terrain.Floor || t[idx - 1] === Terrain.Nest) count++;
    if (t[idx + 1] === Terrain.Floor || t[idx + 1] === Terrain.Nest) count++;
    if (t[idx - w] === Terrain.Floor || t[idx - w] === Terrain.Nest) count++;
    if (t[idx + w] === Terrain.Floor || t[idx + w] === Terrain.Nest) count++;
    return count;
  }

  getFoodAt(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return 0;
    return this.food[gy * this.width + gx];
  }

  takeFoodAt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    const idx = gy * this.width + gx;
    if (this.food[idx] >= 1) {
      this.food[idx] -= 1;
      if (this.food[idx] < 0.01) this.food[idx] = 0;
      return true;
    }
    return false;
  }

  dropFoodAt(x: number, y: number): void {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) return;
    const idx = gy * this.width + gx;
    if (this.terrain[idx] === Terrain.Floor) {
      this.food[idx] = Math.min(12, this.food[idx] + 1);
    }
  }

  getDebrisAt(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return 0;
    return this.debris[gy * this.width + gx];
  }

  takeDebrisAt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    const idx = gy * this.width + gx;
    if (this.debris[idx] >= 1) {
      this.debris[idx] -= 1;
      if (this.debris[idx] < 0.01) this.debris[idx] = 0;
      return true;
    }
    return false;
  }

  dropDebrisAt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) return false;
    const idx = gy * this.width + gx;
    if (this.terrain[idx] === Terrain.Floor) {
      this.debris[idx] = Math.min(8, this.debris[idx] + 1);
      return true;
    }
    return false;
  }

  excavateAt(x: number, y: number, power = 1): ExcavationResult {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 2 || gy < 2 || gx >= this.width - 2 || gy >= this.height - 2) {
      return { dugGrain: false, cellCleared: false };
    }
    const idx = gy * this.width + gx;
    if (this.terrain[idx] !== Terrain.Dirt) {
      return { dugGrain: false, cellCleared: false };
    }

    this.soil[idx] -= power;
    if (this.soil[idx] <= 0.01) {
      this.soil[idx] = 0;
      this.terrain[idx] = Terrain.Floor;
      return { dugGrain: true, cellCleared: true };
    }
    return { dugGrain: true, cellCleared: false };
  }

  depositPheromone(channel: PheromoneChannel, x: number, y: number, amount: number): void {
    if (amount <= 0) return;
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) return;
    const idx = gy * this.width + gx;
    const t = this.terrain[idx];
    if (t === Terrain.Wall || t === Terrain.Dirt) return;

    if (channel === 'alarm') this.alarmActive = true;
    if (channel === 'dig') this.digActive = true;
    if (channel === 'brood') this.broodActive = true;

    const field = this.getChannelArray(channel);
    const nextVal = field[idx] + amount * (1 - field[idx] * 0.65);
    field[idx] = nextVal > 1 ? 1 : nextVal;
  }

  samplePheromone(channel: PheromoneChannel, x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return 0;
    return this.getChannelArray(channel)[gy * this.width + gx];
  }

  samplePheromoneSmooth(channel: PheromoneChannel, x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) {
      return this.samplePheromone(channel, x, y);
    }
    const field = this.getChannelArray(channel);
    const w = this.width;
    const idx = gy * w + gx;
    return (
      field[idx] * 0.44 +
      (field[idx - 1] + field[idx + 1] + field[idx - w] + field[idx + w]) * 0.14
    );
  }

  setCellTerrain(gx: number, gy: number, kind: TerrainKind, compaction = 2): void {
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return;
    const idx = gy * this.width + gx;
    this.terrain[idx] = kind;
    if (kind === Terrain.Wall) {
      this.soil[idx] = 0;
      this.food[idx] = 0;
      this.debris[idx] = 0;
      this.home[idx] = 0;
      this.foodPheromone[idx] = 0;
      this.alarm[idx] = 0;
      this.digPheromone[idx] = 0;
      this.broodPheromone[idx] = 0;
    } else if (kind === Terrain.Dirt) {
      this.soil[idx] = compaction;
      this.food[idx] = 0;
      this.debris[idx] = 0;
      this.home[idx] = 0;
      this.foodPheromone[idx] = 0;
      this.alarm[idx] = 0;
      this.digPheromone[idx] = 0;
      this.broodPheromone[idx] = 0;
    } else if (kind === Terrain.Nest) {
      this.soil[idx] = 0;
      this.food[idx] = 0;
      this.debris[idx] = 0;
    } else {
      this.soil[idx] = 0;
    }
  }

  rebuildNestCache(): void {
    this.nestIndices.length = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.terrain[i] === Terrain.Nest) {
        this.nestIndices.push(i);
      }
    }
  }

  paintCircleTerrain(
    cx: number,
    cy: number,
    radius: number,
    kind: TerrainKind,
    compaction = 2,
  ): void {
    const r2 = radius * radius;
    const minX = Math.max(1, Math.floor(cx - radius));
    const maxX = Math.min(this.width - 2, Math.ceil(cx + radius));
    const minY = Math.max(1, Math.floor(cy - radius));
    const maxY = Math.min(this.height - 2, Math.ceil(cy + radius));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          if (kind !== Terrain.Nest && this.terrain[y * this.width + x] === Terrain.Nest) {
            continue;
          }
          this.setCellTerrain(x, y, kind, compaction);
        }
      }
    }
    if (kind === Terrain.Nest) {
      this.rebuildNestCache();
    }
  }

  paintCircleFood(cx: number, cy: number, radius: number, density = 6): void {
    const r2 = radius * radius;
    const minX = Math.max(2, Math.floor(cx - radius));
    const maxX = Math.min(this.width - 3, Math.ceil(cx + radius));
    const minY = Math.max(2, Math.floor(cy - radius));
    const maxY = Math.min(this.height - 3, Math.ceil(cy + radius));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] === Terrain.Floor) {
            const falloff = 1 - Math.sqrt(d2) / (radius + 0.5);
            const amount = Math.max(1, Math.round(density * (0.45 + 0.55 * falloff)));
            this.food[idx] = Math.min(12, Math.max(this.food[idx], amount));
          }
        }
      }
    }
  }

  paintCircleDebris(cx: number, cy: number, radius: number, density = 3): void {
    const r2 = radius * radius;
    const minX = Math.max(2, Math.floor(cx - radius));
    const maxX = Math.min(this.width - 3, Math.ceil(cx + radius));
    const minY = Math.max(2, Math.floor(cy - radius));
    const maxY = Math.min(this.height - 3, Math.ceil(cy + radius));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] === Terrain.Floor) {
            this.debris[idx] = Math.min(8, Math.max(this.debris[idx], density));
          }
        }
      }
    }
  }

  eraseCircle(cx: number, cy: number, radius: number): void {
    const r2 = radius * radius;
    const minX = Math.max(1, Math.floor(cx - radius));
    const maxX = Math.min(this.width - 2, Math.ceil(cx + radius));
    const minY = Math.max(1, Math.floor(cy - radius));
    const maxY = Math.min(this.height - 2, Math.ceil(cy + radius));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] === Terrain.Wall || this.terrain[idx] === Terrain.Dirt) {
            this.terrain[idx] = Terrain.Floor;
            this.soil[idx] = 0;
          }
          this.food[idx] = 0;
          this.debris[idx] = 0;
          this.alarm[idx] = 0;
          this.digPheromone[idx] = 0;
        }
      }
    }
  }

  paintCircleAlarm(cx: number, cy: number, radius: number): void {
    const r2 = radius * radius;
    const minX = Math.max(1, Math.floor(cx - radius));
    const maxX = Math.min(this.width - 2, Math.ceil(cx + radius));
    const minY = Math.max(1, Math.floor(cy - radius));
    const maxY = Math.min(this.height - 2, Math.ceil(cy + radius));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] !== Terrain.Wall && this.terrain[idx] !== Terrain.Dirt) {
            this.alarm[idx] = 1;
            this.alarmActive = true;
          }
        }
      }
    }
  }

  totalFoodRemaining(): number {
    let sum = 0;
    for (let i = 0; i < this.size; i++) {
      sum += this.food[i];
    }
    return Math.round(sum);
  }

  totalDebrisCount(): number {
    let sum = 0;
    for (let i = 0; i < this.size; i++) {
      sum += this.debris[i];
    }
    return Math.round(sum);
  }

  stepPheromones(evaporationRate: number, diffusionRate: number): void {
    for (let i = 0; i < this.nestIndices.length; i++) {
      this.home[this.nestIndices[i]] = 1.0;
    }

    const homeKeep = Math.max(0, 1 - evaporationRate * 0.85);
    const foodKeep = Math.max(0, 1 - evaporationRate * 1.1);

    this.diffuseChannel(this.home, this.homeScratch, diffusionRate, homeKeep);
    this.diffuseChannel(
      this.foodPheromone,
      this.foodPheromoneScratch,
      diffusionRate * 0.85,
      foodKeep,
    );

    let tmp = this.home;
    this.home = this.homeScratch;
    this.homeScratch = tmp;

    tmp = this.foodPheromone;
    this.foodPheromone = this.foodPheromoneScratch;
    this.foodPheromoneScratch = tmp;

    if (this.digActive) {
      const digKeep = Math.max(0, 1 - Math.min(0.06, evaporationRate * 1.9 + 0.002));
      const anyDig = this.diffuseChannel(
        this.digPheromone,
        this.digPheromoneScratch,
        diffusionRate * 0.9,
        digKeep,
      );
      tmp = this.digPheromone;
      this.digPheromone = this.digPheromoneScratch;
      this.digPheromoneScratch = tmp;
      this.digActive = anyDig;
    }

    if (this.broodActive) {
      const broodKeep = Math.max(0, 1 - Math.min(0.08, evaporationRate * 3.5 + 0.015));
      const anyBrood = this.diffuseChannel(
        this.broodPheromone,
        this.broodPheromoneScratch,
        Math.min(0.32, diffusionRate * 1.25),
        broodKeep,
      );
      tmp = this.broodPheromone;
      this.broodPheromone = this.broodPheromoneScratch;
      this.broodPheromoneScratch = tmp;
      this.broodActive = anyBrood;
    }

    if (this.alarmActive) {
      const alarmKeep = Math.max(0, 1 - Math.min(0.18, evaporationRate * 6.5 + 0.012));
      const anyAlarm = this.diffuseChannel(
        this.alarm,
        this.alarmScratch,
        Math.min(0.45, diffusionRate * 2.0),
        alarmKeep,
      );
      tmp = this.alarm;
      this.alarm = this.alarmScratch;
      this.alarmScratch = tmp;
      this.alarmActive = anyAlarm;
    }
  }

  private diffuseChannel(
    src: Float32Array,
    dst: Float32Array,
    diffusion: number,
    retention: number,
  ): boolean {
    const w = this.width;
    const h = this.height;
    const terrain = this.terrain;
    const wall = Terrain.Wall;
    const dirt = Terrain.Dirt;
    const keepSelf = (1 - diffusion) * retention;
    const shareNeighbor = diffusion * 0.25 * retention;
    let hasAny = false;

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const t = terrain[idx];
        if (t === wall || t === dirt) {
          dst[idx] = 0;
          continue;
        }

        const c = src[idx];
        const neighbors = src[idx - 1] + src[idx + 1] + src[idx - w] + src[idx + w];
        if (c === 0 && neighbors === 0) {
          dst[idx] = 0;
          continue;
        }

        const mixed = c * keepSelf + neighbors * shareNeighbor;
        if (mixed < 0.0005) {
          dst[idx] = 0;
        } else {
          dst[idx] = mixed;
          hasAny = true;
        }
      }
    }

    return hasAny;
  }

  private getChannelArray(channel: PheromoneChannel): Float32Array {
    switch (channel) {
      case 'home':
        return this.home;
      case 'food':
        return this.foodPheromone;
      case 'alarm':
        return this.alarm;
      case 'dig':
        return this.digPheromone;
      case 'brood':
        return this.broodPheromone;
    }
  }
}
