import { Terrain, type PheromoneChannel, type TerrainKind } from './types.ts';

export interface ExcavationResult {
  readonly dugGrain: boolean;
  readonly cellCleared: boolean;
}

/**
 * 2D Environment Grid (v0.6) storing:
 * - Terrain (Floor, Wall, Nest, Dirt) + soil compaction
 * - Resources (forageable seeds/food, dry granary storedSeeds, drinking water, debris/refuse)
 * - 5 double-buffered pheromone channels (HOME, FOOD, ALARM, DIG, BROOD)
 * - 3 physical microclimate fields (humidity, temperature, light) with physical diffusion
 */
export class EnvironmentGrid {
  readonly width: number;
  readonly height: number;
  readonly size: number;

  readonly terrain: Uint8Array;
  readonly soil: Float32Array;
  readonly food: Float32Array;
  readonly storedSeeds: Float32Array;
  readonly water: Float32Array;
  readonly debris: Float32Array;

  // Physical microclimate fields (0..1) and fixed environmental emitters
  humidity: Float32Array;
  temperature: Float32Array;
  light: Float32Array;

  readonly humiditySource: Float32Array;
  readonly temperatureSource: Float32Array;
  readonly lightSource: Float32Array;

  hasMicroclimate = false;
  ambientHumidity = 0.22;
  ambientTemp = 0.25; // ~23°C
  ambientLight = 0.1; // covered/dark default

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
    this.storedSeeds = new Float32Array(this.size);
    this.water = new Float32Array(this.size);
    this.debris = new Float32Array(this.size);

    this.humidity = new Float32Array(this.size);
    this.temperature = new Float32Array(this.size);
    this.light = new Float32Array(this.size);
    this.humiditySource = new Float32Array(this.size);
    this.temperatureSource = new Float32Array(this.size);
    this.lightSource = new Float32Array(this.size);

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
    this.storedSeeds.fill(0);
    this.water.fill(0);
    this.debris.fill(0);
    this.humidity.fill(0.45);
    this.temperature.fill(0.42);
    this.light.fill(0.45);
    this.humiditySource.fill(0);
    this.temperatureSource.fill(0);
    this.lightSource.fill(0);
    this.hasMicroclimate = false;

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

  /**
   * Measures local tactile clearance around (x, y) at antenna/body span (~4.2 cells)
   * across 8 compass directions. Narrow corridors score <= 5; spacious chambers score 7..8.
   */
  countChamberSpace(x: number, y: number, radius = 4.2): number {
    const d = radius * 0.7071;
    let open = 0;
    if (!this.isSolid(x + radius, y)) open++;
    if (!this.isSolid(x - radius, y)) open++;
    if (!this.isSolid(x, y + radius)) open++;
    if (!this.isSolid(x, y - radius)) open++;
    if (!this.isSolid(x + d, y + d)) open++;
    if (!this.isSolid(x - d, y + d)) open++;
    if (!this.isSolid(x + d, y - d)) open++;
    if (!this.isSolid(x - d, y - d)) open++;
    return open;
  }

  sampleHumidity(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return this.ambientHumidity;
    return this.humidity[gy * this.width + gx];
  }

  sampleTemperature(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return this.ambientTemp;
    return this.temperature[gy * this.width + gx];
  }

  sampleLight(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return this.ambientLight;
    return this.light[gy * this.width + gx];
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

  getStoredSeedAt(x: number, y: number): number {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return 0;
    return this.storedSeeds[gy * this.width + gx];
  }

  storeSeedAt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 2 || gy < 2 || gx >= this.width - 2 || gy >= this.height - 2) return false;
    const w = this.width;
    const baseIdx = gy * w + gx;
    if (this.terrain[baseIdx] !== Terrain.Floor && this.terrain[baseIdx] !== Terrain.Nest) {
      return false;
    }

    // Granular pile spreading: once a cell holds 2 seeds, roll newly dropped seeds
    // onto the lowest adjacent dry open chamber cell so rich visible seed mounds form.
    let targetIdx = baseIdx;
    if (this.storedSeeds[baseIdx] >= 2) {
      let bestVal = this.storedSeeds[baseIdx];
      const offsets: Array<[number, number]> = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ];
      for (let i = 0; i < offsets.length; i++) {
        const nx = gx + offsets[i][0];
        const ny = gy + offsets[i][1];
        const nIdx = ny * w + nx;
        if (
          this.terrain[nIdx] === Terrain.Floor &&
          this.humidity[nIdx] < 0.46 &&
          this.light[nIdx] < 0.14 &&
          this.storedSeeds[nIdx] < bestVal &&
          this.countChamberSpace(nx + 0.5, ny + 0.5, 4.2) >= 7
        ) {
          bestVal = this.storedSeeds[nIdx];
          targetIdx = nIdx;
        }
      }
    }

    this.storedSeeds[targetIdx] = Math.min(14, this.storedSeeds[targetIdx] + 1);
    return true;
  }

  takeStoredSeedAt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    const idx = gy * this.width + gx;
    if (this.storedSeeds[idx] >= 1) {
      this.storedSeeds[idx] -= 1;
      if (this.storedSeeds[idx] < 0.01) this.storedSeeds[idx] = 0;
      return true;
    }
    return false;
  }

  hasWaterAt(x: number, y: number): boolean {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return false;
    return this.water[gy * this.width + gx] > 0.2;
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
      this.debris[idx] = Math.min(10, this.debris[idx] + 1);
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
    if (kind === Terrain.Wall || kind === Terrain.Dirt) {
      this.soil[idx] = kind === Terrain.Dirt ? compaction : 0;
      this.food[idx] = 0;
      this.storedSeeds[idx] = 0;
      this.water[idx] = 0;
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

  paintRectTerrain(x0: number, y0: number, x1: number, y1: number, kind: TerrainKind): void {
    const minX = Math.max(1, Math.floor(Math.min(x0, x1)));
    const maxX = Math.min(this.width - 2, Math.ceil(Math.max(x0, x1)));
    const minY = Math.max(1, Math.floor(Math.min(y0, y1)));
    const maxY = Math.min(this.height - 2, Math.ceil(Math.max(y0, y1)));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        this.setCellTerrain(x, y, kind);
      }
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

  paintCircleWater(cx: number, cy: number, radius: number): void {
    const r2 = radius * radius;
    for (let y = Math.max(2, Math.floor(cy - radius)); y <= Math.min(this.height - 3, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(2, Math.floor(cx - radius)); x <= Math.min(this.width - 3, Math.ceil(cx + radius)); x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] === Terrain.Floor) {
            this.water[idx] = 1;
            this.humidity[idx] = Math.max(this.humidity[idx], 0.65);
          }
        }
      }
    }
  }

  paintCircleHumiditySource(cx: number, cy: number, radius: number, strength = 1): void {
    this.hasMicroclimate = true;
    const r2 = radius * radius;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(this.height - 2, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(this.width - 2, Math.ceil(cx + radius)); x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          this.humiditySource[y * this.width + x] = strength;
        }
      }
    }
  }

  paintCircleHeatSource(cx: number, cy: number, radius: number, strength = 1): void {
    this.hasMicroclimate = true;
    const r2 = radius * radius;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(this.height - 2, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(this.width - 2, Math.ceil(cx + radius)); x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          this.temperatureSource[y * this.width + x] = strength;
        }
      }
    }
  }

  paintCircleLightSource(cx: number, cy: number, radius: number, strength = 1): void {
    this.hasMicroclimate = true;
    const r2 = radius * radius;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(this.height - 2, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(this.width - 2, Math.ceil(cx + radius)); x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          this.lightSource[y * this.width + x] = strength;
        }
      }
    }
  }

  paintCircleDebris(cx: number, cy: number, radius: number, density = 3): void {
    const r2 = radius * radius;
    for (let y = Math.max(2, Math.floor(cy - radius)); y <= Math.min(this.height - 3, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(2, Math.floor(cx - radius)); x <= Math.min(this.width - 3, Math.ceil(cx + radius)); x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] === Terrain.Floor) {
            this.debris[idx] = Math.min(10, Math.max(this.debris[idx], density));
          }
        }
      }
    }
  }

  eraseCircle(cx: number, cy: number, radius: number): void {
    const r2 = radius * radius;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(this.height - 2, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(this.width - 2, Math.ceil(cx + radius)); x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = y * this.width + x;
          if (this.terrain[idx] === Terrain.Wall || this.terrain[idx] === Terrain.Dirt) {
            this.terrain[idx] = Terrain.Floor;
            this.soil[idx] = 0;
          }
          this.food[idx] = 0;
          this.storedSeeds[idx] = 0;
          this.water[idx] = 0;
          this.debris[idx] = 0;
          this.alarm[idx] = 0;
          this.digPheromone[idx] = 0;
          this.humiditySource[idx] = 0;
          this.temperatureSource[idx] = 0;
          this.lightSource[idx] = 0;
        }
      }
    }
  }

  paintCircleAlarm(cx: number, cy: number, radius: number): void {
    const r2 = radius * radius;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(this.height - 2, Math.ceil(cy + radius)); y++) {
      const dy = y - cy;
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(this.width - 2, Math.ceil(cx + radius)); x++) {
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

  /**
   * Relaxes physical microclimate gradients (humidity through porous plaster/air,
   * temperature through nest walls, and light across open/uncovered regions)
   * using Gauss-Seidel SOR with zero-flux boundaries.
   */
  stepMicroclimate(iterations = 1, applySpoilage = true): void {
    if (!this.hasMicroclimate) return;

    for (let iter = 0; iter < iterations; iter++) {
      // Humidity wicks smoothly through porous plaster/Ytong & air (decay length ~55 cells)
      this.relaxFieldSOR(this.humidity, this.humiditySource, this.ambientHumidity, 0.99991, 1.72, false);
      // Temperature conducts smoothly through nest walls & air (decay length ~34 cells)
      this.relaxFieldSOR(this.temperature, this.temperatureSource, this.ambientTemp, 0.99978, 1.68, false);
      // Light diffuses only across uncovered/open air and attenuates sharply into dark corridors
      this.relaxFieldSOR(this.light, this.lightSource, this.ambientLight, 0.986, 1.25, true);
    }

    if (!applySpoilage) return;

    // Biological realism (Messor barbarus): seeds left in overly wet chambers (> 62% RH) slowly spoil into waste!
    for (let i = 0; i < this.size; i++) {
      if (this.storedSeeds[i] >= 1 && this.humidity[i] > 0.62) {
        this.storedSeeds[i] -= 0.008;
        if (this.storedSeeds[i] < 0.05) {
          this.storedSeeds[i] = 0;
          this.debris[i] = Math.min(10, this.debris[i] + 1);
        }
      }
    }
  }

  private relaxFieldSOR(
    field: Float32Array,
    sources: Float32Array,
    ambient: number,
    alpha: number,
    omega: number,
    blockByWall: boolean,
  ): void {
    const w = this.width;
    const h = this.height;
    const terrain = this.terrain;
    const ambTerm = (1 - alpha) * ambient;

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const src = sources[idx];
        if (src > 0.01) {
          field[idx] = src;
          continue;
        }
        if (blockByWall && terrain[idx] === Terrain.Wall) {
          field[idx] = 0;
          continue;
        }

        const avg = (field[idx - 1] + field[idx + 1] + field[idx - w] + field[idx + w]) * 0.25;
        const target = alpha * avg + ambTerm;
        const next = field[idx] + omega * (target - field[idx]);
        field[idx] = next < 0 ? 0 : next > 1 ? 1 : next;
      }
    }

    // Zero-flux (Neumann) edges so outer borders don't artificially drain the field
    for (let x = 0; x < w; x++) {
      field[x] = field[w + x];
      field[(h - 1) * w + x] = field[(h - 2) * w + x];
    }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      field[row] = field[row + 1];
      field[row + w - 1] = field[row + w - 2];
    }
  }

  totalFoodRemaining(): number {
    let sum = 0;
    for (let i = 0; i < this.size; i++) sum += this.food[i];
    return Math.round(sum);
  }

  totalStoredSeeds(): number {
    let sum = 0;
    for (let i = 0; i < this.size; i++) sum += this.storedSeeds[i];
    return Math.round(sum);
  }

  totalDebrisCount(): number {
    let sum = 0;
    for (let i = 0; i < this.size; i++) sum += this.debris[i];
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
