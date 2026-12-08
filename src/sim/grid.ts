import { Terrain, type PheromoneChannel, type TerrainKind } from './types.ts';

/**
 * 2D Environment Grid storing terrain, food reserves, and three double-buffered
 * pheromone channels (HOME, FOOD, ALARM) with deterministic diffusion and evaporation.
 */
export class EnvironmentGrid {
  readonly width: number;
  readonly height: number;
  readonly size: number;

  readonly terrain: Uint8Array;
  readonly food: Float32Array;

  home: Float32Array;
  foodPheromone: Float32Array;
  alarm: Float32Array;

  private homeScratch: Float32Array;
  private foodPheromoneScratch: Float32Array;
  private alarmScratch: Float32Array;

  /** Cached nest cell indices so nest scent emission is fast and O(nestCells) */
  private nestIndices: number[] = [];
  private alarmActive = false;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.size = width * height;

    this.terrain = new Uint8Array(this.size);
    this.food = new Float32Array(this.size);

    this.home = new Float32Array(this.size);
    this.foodPheromone = new Float32Array(this.size);
    this.alarm = new Float32Array(this.size);

    this.homeScratch = new Float32Array(this.size);
    this.foodPheromoneScratch = new Float32Array(this.size);
    this.alarmScratch = new Float32Array(this.size);
  }

  clear(): void {
    this.terrain.fill(Terrain.Floor);
    this.food.fill(0);
    this.home.fill(0);
    this.foodPheromone.fill(0);
    this.alarm.fill(0);
    this.homeScratch.fill(0);
    this.foodPheromoneScratch.fill(0);
    this.alarmScratch.fill(0);
    this.nestIndices.length = 0;
    this.alarmActive = false;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  index(gx: number, gy: number): number {
    return gy * this.width + gx;
  }

  isWall(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) {
      return true;
    }
    return this.terrain[gy * this.width + gx] === Terrain.Wall;
  }

  isNest(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    return this.terrain[gy * this.width + gx] === Terrain.Nest;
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

  depositPheromone(channel: PheromoneChannel, x: number, y: number, amount: number): void {
    if (amount <= 0) return;
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 1 || gy < 1 || gx >= this.width - 1 || gy >= this.height - 1) return;
    const idx = gy * this.width + gx;
    if (this.terrain[idx] === Terrain.Wall) return;

    if (channel === 'alarm') {
      this.alarmActive = true;
    }

    const field = this.getChannelArray(channel);
    // Asymptotic saturation keeps gradients readable without blowing past 1.0
    const nextVal = field[idx] + amount * (1 - field[idx] * 0.65);
    field[idx] = nextVal > 1 ? 1 : nextVal;
  }

  samplePheromone(channel: PheromoneChannel, x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return 0;
    return this.getChannelArray(channel)[gy * this.width + gx];
  }

  /**
   * Samples a 3x3 local neighborhood average around (x, y) to give antennae
   * smoother physical chemoreception on discrete cells.
   */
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

  setCellTerrain(gx: number, gy: number, kind: TerrainKind): void {
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return;
    const idx = gy * this.width + gx;
    this.terrain[idx] = kind;
    if (kind === Terrain.Wall) {
      this.food[idx] = 0;
      this.home[idx] = 0;
      this.foodPheromone[idx] = 0;
      this.alarm[idx] = 0;
    } else if (kind === Terrain.Nest) {
      this.food[idx] = 0;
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

  paintCircleTerrain(cx: number, cy: number, radius: number, kind: TerrainKind): void {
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
          // Never erase the nest with ordinary wall/eraser brush unless explicitly painting nest
          if (kind !== Terrain.Nest && this.terrain[y * this.width + x] === Terrain.Nest) {
            continue;
          }
          this.setCellTerrain(x, y, kind);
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
          if (this.terrain[idx] === Terrain.Wall) {
            this.terrain[idx] = Terrain.Floor;
          }
          this.food[idx] = 0;
          this.alarm[idx] = 0;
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
          if (this.terrain[idx] !== Terrain.Wall) {
            this.alarm[idx] = 1;
            this.alarmActive = true;
          }
        }
      }
    }
  }

  /**
   * Computes total remaining food units on the map.
   */
  totalFoodRemaining(): number {
    let sum = 0;
    for (let i = 0; i < this.size; i++) {
      sum += this.food[i];
    }
    return Math.round(sum);
  }

  /**
   * Advances pheromone physics by one tick:
   * 1. Nest chamber naturally radiates local HOME scent.
   * 2. Double-buffered 4-neighbor diffusion blocked by walls.
   * 3. Exponential evaporation (alarm evaporates faster than foraging trails).
   */
  stepPheromones(evaporationRate: number, diffusionRate: number): void {
    // Nest cells maintain steady natural colony odor (100% local chemical diffusion)
    for (let i = 0; i < this.nestIndices.length; i++) {
      this.home[this.nestIndices[i]] = 1.0;
    }

    const homeKeep = Math.max(0, 1 - evaporationRate * 0.85);
    const foodKeep = Math.max(0, 1 - evaporationRate * 1.1);

    this.diffuseChannel(this.home, this.homeScratch, diffusionRate, homeKeep);
    this.diffuseChannel(this.foodPheromone, this.foodPheromoneScratch, diffusionRate * 0.85, foodKeep);

    let tmp = this.home;
    this.home = this.homeScratch;
    this.homeScratch = tmp;

    tmp = this.foodPheromone;
    this.foodPheromone = this.foodPheromoneScratch;
    this.foodPheromoneScratch = tmp;

    if (this.alarmActive) {
      const alarmKeep = Math.max(0, 1 - Math.min(0.18, evaporationRate * 8 + 0.018));
      const anyAlarm = this.diffuseChannel(
        this.alarm,
        this.alarmScratch,
        Math.min(0.45, diffusionRate * 1.8),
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
    const keepSelf = (1 - diffusion) * retention;
    const shareNeighbor = diffusion * 0.25 * retention;
    let hasAny = false;

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        if (terrain[idx] === wall) {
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
    }
  }
}
