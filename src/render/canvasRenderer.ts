import { ANT_PACK_STRIDE, CARGO_TO_CODE, STATE_TO_CODE, type WorldSnapshot } from '../sim/snapshot.ts';
import { Terrain, type AntAgent, type BroodEntity, type IntruderEntity, type QueenEntity } from '../sim/types.ts';
import type { AntColonyWorld } from '../sim/world.ts';

export interface RenderLayers {
  showHomePheromone: boolean;
  showFoodPheromone: boolean;
  showDigPheromone: boolean;
  showBroodPheromone: boolean;
  showAlarmPheromone: boolean;
  showHumidity: boolean;
  showTemperature: boolean;
  showLight: boolean;
  showAntSensors: boolean;
}

export interface BrushPreview {
  worldX: number;
  worldY: number;
  radius: number;
  color: string;
}

/**
 * High-DPI Canvas 2D renderer for the digital formicarium (v0.6).
 * Supports both direct `AntColonyWorld` rendering and zero-jank
 * transferable `WorldSnapshot` frames streamed from `simWorker.ts`,
 * plus physical microclimate overlays (humidity, temperature, light),
 * dry seed granaries, and freshwater drinking pools.
 */
export class FormicariumRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  private readonly fieldCanvas: HTMLCanvasElement;
  private readonly fieldCtx: CanvasRenderingContext2D;
  private readonly fieldImageData: ImageData;
  private readonly fieldPixels: Uint8ClampedArray;

  private readonly soilNoise: Uint8Array;
  private readonly width: number;
  private readonly height: number;

  private scaleX = 1;
  private scaleY = 1;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, worldWidth: number, worldHeight: number) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = ctx;
    this.width = worldWidth;
    this.height = worldHeight;

    this.fieldCanvas = document.createElement('canvas');
    this.fieldCanvas.width = worldWidth;
    this.fieldCanvas.height = worldHeight;
    const fCtx = this.fieldCanvas.getContext('2d');
    if (!fCtx) {
      throw new Error('Could not acquire offscreen 2D context');
    }
    this.fieldCtx = fCtx;
    this.fieldImageData = fCtx.createImageData(worldWidth, worldHeight);
    this.fieldPixels = this.fieldImageData.data;

    this.soilNoise = new Uint8Array(worldWidth * worldHeight);
    let h = 0x811c9dc5;
    for (let i = 0; i < this.soilNoise.length; i++) {
      h ^= i;
      h = Math.imul(h, 0x01000193);
      this.soilNoise[i] = (h >>> 24) & 0xff;
    }

    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = Math.max(280, Math.floor(rect.width));
    const displayH = Math.max(180, Math.floor(rect.height));

    this.canvas.width = Math.floor(displayW * this.dpr);
    this.canvas.height = Math.floor(displayH * this.dpr);

    this.scaleX = displayW / this.width;
    this.scaleY = displayH / this.height;
  }

  clientToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const relX = (clientX - rect.left) / Math.max(1, rect.width);
    const relY = (clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(this.width - 0.01, relX * this.width)),
      y: Math.max(0, Math.min(this.height - 0.01, relY * this.height)),
    };
  }

  renderSnapshot(
    snap: WorldSnapshot,
    layers: RenderLayers,
    brush: BrushPreview | null,
  ): void {
    this.updateFieldArrays(
      snap.terrain,
      snap.soil,
      snap.food,
      snap.storedSeeds,
      snap.water,
      snap.debris,
      snap.humidity,
      snap.temperature,
      snap.light,
      snap.hasMicroclimate,
      snap.home,
      snap.foodPheromone,
      snap.digPheromone,
      snap.broodPheromone,
      snap.alarm,
      snap.nestX,
      snap.nestY,
      snap.nestRadius,
      layers,
    );

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const displayW = this.width * this.scaleX;
    const displayH = this.height * this.scaleY;

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fieldCanvas, 0, 0, displayW, displayH);

    if (!snap.hasMicroclimate) {
      this.drawNestRimCoords(ctx, snap.nestX, snap.nestY, snap.nestRadius);
    }

    this.drawStoredSeeds(ctx, snap.storedSeeds);

    for (let i = 0; i < snap.brood.length; i++) {
      this.drawBrood(ctx, snap.brood[i]);
    }

    this.drawQueen(ctx, snap.queen);

    for (let i = 0; i < snap.intruders.length; i++) {
      this.drawIntruder(ctx, snap.intruders[i]);
    }

    const selId = snap.selectedAnt?.id ?? -1;
    const packed = snap.packedAnts;
    for (let i = 0; i < snap.antCount; i++) {
      const base = i * ANT_PACK_STRIDE;
      const id = packed[base];
      const x = packed[base + 1];
      const y = packed[base + 2];
      const angle = packed[base + 3];
      const isSoldier = packed[base + 4] === 1;
      const cargoCode = packed[base + 5];
      const stateCode = packed[base + 6];
      this.drawPackedAnt(ctx, x, y, angle, isSoldier, cargoCode, stateCode, id === selId);
    }

    if (snap.selectedAnt && layers.showAntSensors) {
      this.drawSensoryOverlayCoords(
        ctx,
        snap.selectedAnt,
        snap.antennaReach,
        snap.antennaAngle,
      );
    }

    if (brush) {
      this.drawBrushPreview(ctx, brush);
    }

    ctx.restore();
  }

  render(
    world: AntColonyWorld,
    layers: RenderLayers,
    selectedAntId: number | null,
    brush: BrushPreview | null,
  ): void {
    const g = world.grid;
    this.updateFieldArrays(
      g.terrain,
      g.soil,
      g.food,
      g.storedSeeds,
      g.water,
      g.debris,
      g.humidity,
      g.temperature,
      g.light,
      g.hasMicroclimate,
      g.home,
      g.foodPheromone,
      g.digPheromone,
      g.broodPheromone,
      g.alarm,
      world.nestX,
      world.nestY,
      world.nestRadius,
      layers,
    );

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const displayW = this.width * this.scaleX;
    const displayH = this.height * this.scaleY;

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fieldCanvas, 0, 0, displayW, displayH);

    if (!g.hasMicroclimate) {
      this.drawNestRimCoords(ctx, world.nestX, world.nestY, world.nestRadius);
    }

    this.drawStoredSeeds(ctx, g.storedSeeds);

    for (let i = 0; i < world.brood.length; i++) {
      this.drawBrood(ctx, world.brood[i]);
    }

    this.drawQueen(ctx, world.queen);

    for (let i = 0; i < world.intruders.length; i++) {
      this.drawIntruder(ctx, world.intruders[i]);
    }

    let selectedAnt: AntAgent | null = null;
    for (let i = 0; i < world.ants.length; i++) {
      const ant = world.ants[i];
      if (ant.id === selectedAntId) {
        selectedAnt = ant;
      }
      this.drawPackedAnt(
        ctx,
        ant.x,
        ant.y,
        ant.angle,
        ant.caste === 'soldier',
        CARGO_TO_CODE[ant.cargo],
        STATE_TO_CODE[ant.state],
        ant.id === selectedAntId,
      );
    }

    if (selectedAnt && layers.showAntSensors) {
      this.drawSensoryOverlayCoords(
        ctx,
        selectedAnt,
        world.config.antennaReach,
        world.config.antennaAngle,
      );
    }

    if (brush) {
      this.drawBrushPreview(ctx, brush);
    }

    ctx.restore();
  }

  private updateFieldArrays(
    terrain: Uint8Array,
    soil: Float32Array,
    food: Float32Array,
    storedSeeds: Float32Array,
    water: Float32Array,
    debris: Float32Array,
    humidity: Float32Array,
    temperature: Float32Array,
    light: Float32Array,
    hasMicroclimate: boolean,
    home: Float32Array,
    foodP: Float32Array,
    digP: Float32Array,
    broodP: Float32Array,
    alarm: Float32Array,
    nestX: number,
    nestY: number,
    nestRadius: number,
    layers: RenderLayers,
  ): void {
    const w = this.width;
    const h = this.height;
    const pixels = this.fieldPixels;
    const noise = this.soilNoise;

    const showHome = layers.showHomePheromone;
    const showFood = layers.showFoodPheromone;
    const showDig = layers.showDigPheromone;
    const showBrood = layers.showBroodPheromone;
    const showAlarm = layers.showAlarmPheromone;
    const showHumidity = layers.showHumidity && hasMicroclimate;
    const showTemperature = layers.showTemperature && hasMicroclimate;
    const showLight = layers.showLight && hasMicroclimate;

    const wallKind = Terrain.Wall;
    const nestKind = Terrain.Nest;
    const dirtKind = Terrain.Dirt;

    for (let y = 0; y < h; y++) {
      const row = y * w;
      const strata = Math.sin(y * 0.24) * 5 + Math.cos(y * 0.09) * 3;

      for (let x = 0; x < w; x++) {
        const idx = row + x;
        const p = idx * 4;
        const t = terrain[idx];
        const grain = ((noise[idx] - 128) * 0.08) | 0;

        if (t === wallKind) {
          const topOpen = y > 0 && terrain[idx - w] !== wallKind;
          const leftOpen = x > 0 && terrain[idx - 1] !== wallKind;
          const bottomOpen = y < h - 1 && terrain[idx + w] !== wallKind;
          let bevel = 0;
          if (topOpen || leftOpen) bevel += 14;
          if (bottomOpen) bevel -= 10;

          let wr = 66 + grain * 1.3 + bevel;
          let wg = 63 + grain * 1.2 + bevel;
          let wb = 60 + grain * 1.1 + bevel;

          if (hasMicroclimate) {
            // Subtle porous plaster/Ytong dampness & warmth cues on walls
            const hum = humidity[idx];
            if (hum > 0.45) {
              const damp = (hum - 0.45) * 1.1;
              wr -= damp * 14;
              wg += damp * 4;
              wb += damp * 22;
            }
            const temp = temperature[idx];
            if (temp > 0.52) {
              const hot = (temp - 0.52) * 1.2;
              wr += hot * 24;
              wg += hot * 6;
              wb -= hot * 8;
            }
            if (showHumidity && hum > 0.28) {
              const hInt = Math.min(1, (hum - 0.28) / 0.72);
              wr -= hInt * 12;
              wg += hInt * 32;
              wb += hInt * 68;
            }
            if (showTemperature && temp > 0.38) {
              const tInt = Math.min(1, (temp - 0.38) / 0.62);
              wr += tInt * 72;
              wg += tInt * 18;
              wb -= tInt * 14;
            }
          }

          pixels[p] = clampByte(wr);
          pixels[p + 1] = clampByte(wg);
          pixels[p + 2] = clampByte(wb);
          pixels[p + 3] = 255;
          continue;
        }

        if (t === dirtKind) {
          const openAdj =
            (y > 0 && terrain[idx - w] === Terrain.Floor) ||
            (y < h - 1 && terrain[idx + w] === Terrain.Floor) ||
            (x > 0 && terrain[idx - 1] === Terrain.Floor) ||
            (x < w - 1 && terrain[idx + 1] === Terrain.Floor);
          const rim = openAdj ? -12 : 0;
          const loosened = soil[idx] < 1.5 ? 10 : 0;

          pixels[p] = clampByte(86 + strata + grain * 1.5 + rim + loosened);
          pixels[p + 1] = clampByte(62 + strata * 0.72 + grain * 1.2 + rim + loosened * 0.7);
          pixels[p + 2] = clampByte(42 + strata * 0.45 + grain * 0.9 + rim * 0.8 + loosened * 0.4);
          pixels[p + 3] = 255;
          continue;
        }

        if (t === nestKind) {
          const dx = x - nestX;
          const dy = y - nestY;
          const distNorm = Math.min(1, Math.sqrt(dx * dx + dy * dy) / nestRadius);
          const warmth = 1 - distNorm * 0.45;
          let nr = 96 * warmth + 32 + grain;
          let ng = 62 * warmth + 22 + grain * 0.8;
          let nb = 36 * warmth + 14 + grain * 0.5;
          if (showBrood && broodP[idx] > 0.01) {
            const bv = Math.min(1, Math.pow(broodP[idx], 0.7));
            nr += bv * 60;
            ng += bv * 48;
            nb += bv * 32;
          }
          if (showAlarm && alarm[idx] > 0.01) {
            const av = Math.min(1, Math.pow(alarm[idx], 0.65));
            nr += av * 140;
            ng -= av * 20;
            nb -= av * 15;
          }
          pixels[p] = clampByte(nr);
          pixels[p + 1] = clampByte(ng);
          pixels[p + 2] = clampByte(nb);
          pixels[p + 3] = 255;
          continue;
        }

        let r = 27 + grain;
        let g = 23 + grain * 0.85;
        let b = 19 + grain * 0.7;

        // Subtle natural daylight contrast between bright Outworld and dark covered labyrinth
        if (hasMicroclimate) {
          const lum = light[idx];
          if (lum > 0.22) {
            const glow = Math.min(1, (lum - 0.22) / 0.78);
            r += glow * 26;
            g += glow * 22;
            b += glow * 14;
          }

          if (showHumidity && humidity[idx] > 0.26) {
            const hInt = Math.min(1, (humidity[idx] - 0.26) / 0.74);
            r += hInt * 6;
            g += hInt * 54;
            b += hInt * 108;
          }

          if (showTemperature && temperature[idx] > 0.36) {
            const tInt = Math.min(1, (temperature[idx] - 0.36) / 0.64);
            r += tInt * 116;
            g += tInt * 36;
            b += tInt * 6;
          }

          if (showLight && lum > 0.25) {
            const lInt = Math.min(1, (lum - 0.25) / 0.75);
            r += lInt * 48;
            g += lInt * 44;
            b += lInt * 18;
          }
        }

        // Freshwater drinking pool
        const waterAmt = water[idx];
        if (waterAmt > 0.2) {
          r = r * 0.22 + 34 + grain * 0.4;
          g = g * 0.22 + 132 + grain * 0.6;
          b = b * 0.22 + 188 + grain * 0.8;
        }

        const deb = debris[idx];
        if (deb > 0.1) {
          const dNorm = Math.min(1, deb / 5);
          const blend = 0.35 + 0.55 * dNorm;
          const dr = 148 + 38 * dNorm + grain * 1.4;
          const dg = 112 + 30 * dNorm + grain * 1.1;
          const db = 72 + 20 * dNorm + grain * 0.8;
          r = r * (1 - blend) + dr * blend;
          g = g * (1 - blend) + dg * blend;
          b = b * (1 - blend) + db * blend;
        }

        if (showHome && home[idx] > 0.008) {
          const intensity = Math.min(1, Math.pow(home[idx], 0.72));
          r += intensity * 18;
          g += intensity * 84;
          b += intensity * 116;
        }

        if (showFood && foodP[idx] > 0.008) {
          const intensity = Math.min(1, Math.pow(foodP[idx], 0.65));
          r += intensity * 195;
          g += intensity * 124;
          b += intensity * 18;
        }

        if (showDig && digP[idx] > 0.008) {
          const intensity = Math.min(1, Math.pow(digP[idx], 0.68));
          r += intensity * 38;
          g += intensity * 165;
          b += intensity * 118;
        }

        if (showBrood && broodP[idx] > 0.01) {
          const intensity = Math.min(1, Math.pow(broodP[idx], 0.7));
          r += intensity * 110;
          g += intensity * 88;
          b += intensity * 62;
        }

        if (showAlarm && alarm[idx] > 0.01) {
          const intensity = Math.min(1, Math.pow(alarm[idx], 0.65));
          r += intensity * 210;
          g += intensity * 36;
          b += intensity * 28;
        }

        // Dry granary stored seeds (warm golden wheat-amber piles)
        const seedAmt = storedSeeds[idx];
        if (seedAmt > 0.05) {
          const sNorm = Math.min(1, seedAmt / 8);
          const blend = 0.55 + 0.45 * sNorm;
          const sr = 204 + 42 * sNorm + grain;
          const sg = 160 + 44 * sNorm + grain * 0.8;
          const sb = 64 + 22 * sNorm;
          r = r * (1 - blend) + sr * blend;
          g = g * (1 - blend) + sg * blend;
          b = b * (1 - blend) + sb * blend;
        }

        const foodAmt = food[idx];
        if (foodAmt > 0.05) {
          const fNorm = Math.min(1, foodAmt / 8);
          const blend = 0.45 + 0.55 * fNorm;
          const fr = 104 + 44 * fNorm + grain;
          const fg = 176 + 52 * fNorm + grain;
          const fb = 68 + 20 * fNorm;
          r = r * (1 - blend) + fr * blend;
          g = g * (1 - blend) + fg * blend;
          b = b * (1 - blend) + fb * blend;
        }

        pixels[p] = clampByte(r);
        pixels[p + 1] = clampByte(g);
        pixels[p + 2] = clampByte(b);
        pixels[p + 3] = 255;
      }
    }

    this.fieldCtx.putImageData(this.fieldImageData, 0, 0);
  }

  private drawNestRimCoords(
    ctx: CanvasRenderingContext2D,
    nestX: number,
    nestY: number,
    nestRadius: number,
  ): void {
    const cx = nestX * this.scaleX;
    const cy = nestY * this.scaleY;
    const rx = nestRadius * this.scaleX;
    const ry = nestRadius * this.scaleY;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(217, 155, 67, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Renders crisp golden-wheat stored seed kernels ON TOP of pheromone layers so
   * Messor barbarus dry granary reserves stand out unmistakably inside dark chambers.
   */
  private drawStoredSeeds(ctx: CanvasRenderingContext2D, storedSeeds: Float32Array): void {
    const w = this.width;
    const h = this.height;
    const sx = this.scaleX;
    const sy = this.scaleY;
    const u = Math.min(sx, sy);
    const rx = Math.max(1.5, u * 0.42);
    const ry = Math.max(1.0, u * 0.26);

    ctx.save();
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = 'rgba(72, 48, 14, 0.85)';

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const amt = storedSeeds[row + x];
        if (amt < 0.8) continue;

        const cx = (x + 0.5) * sx;
        const cy = (y + 0.5) * sy;
        const kernels = amt >= 4 ? 3 : amt >= 2 ? 2 : 1;

        for (let k = 0; k < kernels; k++) {
          const ox = k === 0 ? 0 : k === 1 ? rx * 0.65 : -rx * 0.6;
          const oy = k === 0 ? 0 : k === 1 ? ry * 0.65 : -ry * 0.55;
          const rot = ((x * 13 + y * 7 + k * 5) % 10) * 0.31;

          ctx.fillStyle = k === 0 ? '#f6d167' : '#e4b23c';
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

  private drawBrood(ctx: CanvasRenderingContext2D, b: BroodEntity): void {
    const px = b.x * this.scaleX;
    const py = b.y * this.scaleY;
    const u = Math.min(this.scaleX, this.scaleY);

    ctx.save();
    ctx.translate(px, py);
    if (b.stage === 'egg') {
      ctx.fillStyle = '#f8f5ec';
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1.3, u * 0.28), Math.max(0.9, u * 0.2), 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.stage === 'larva') {
      ctx.fillStyle = b.hunger > 0.55 ? '#fde6b8' : '#f2e8cf';
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1.9, u * 0.42), Math.max(1.2, u * 0.26), -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(130, 95, 55, 0.45)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#c89b62';
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2.1, u * 0.48), Math.max(1.3, u * 0.28), 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(72, 46, 22, 0.6)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawQueen(ctx: CanvasRenderingContext2D, q: QueenEntity): void {
    const px = q.x * this.scaleX;
    const py = q.y * this.scaleY;
    const unit = Math.min(this.scaleX, this.scaleY);
    const len = Math.max(5.2, unit * 1.48);

    ctx.save();
    ctx.translate(px, py);

    // Subtle visual ring + crisp micro-label while the Queen is actively migrating to a better chamber
    if (q.isRelocating) {
      ctx.beginPath();
      ctx.arc(0, 0, len * 1.8, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(235, 174, 72, 0.78)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '600 9.5px Inter, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(19, 17, 15, 0.78)';
      const tagW = 86;
      ctx.fillRect(-tagW / 2, -len * 1.8 - 16, tagW, 13);
      ctx.fillStyle = '#f5c76e';
      ctx.fillText('Rainha migrando', 0, -len * 1.8 - 6.5);
    }

    ctx.rotate(q.angle);

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(0, 1.4, len * 1.2, len * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();

    // Regal gaster (abdomen) with warm amber bands
    ctx.fillStyle = '#5a2e16';
    ctx.beginPath();
    ctx.ellipse(-len * 0.68, 0, len * 0.72, len * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#df9a3b';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-len * 0.82, -len * 0.34);
    ctx.lineTo(-len * 0.82, len * 0.34);
    ctx.moveTo(-len * 0.5, -len * 0.38);
    ctx.lineTo(-len * 0.5, len * 0.38);
    ctx.stroke();

    // Thorax
    ctx.fillStyle = '#c8843b';
    ctx.beginPath();
    ctx.ellipse(len * 0.12, 0, len * 0.38, len * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head
    ctx.fillStyle = '#e4ad63';
    ctx.beginPath();
    ctx.arc(len * 0.64, 0, len * 0.28, 0, Math.PI * 2);
    ctx.fill();

    // Antennae
    ctx.strokeStyle = 'rgba(245, 222, 179, 0.85)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(len * 0.8, -len * 0.12);
    ctx.lineTo(len * 1.32, -len * 0.48);
    ctx.moveTo(len * 0.8, len * 0.12);
    ctx.lineTo(len * 1.32, len * 0.48);
    ctx.stroke();

    ctx.restore();
  }

  private drawIntruder(ctx: CanvasRenderingContext2D, intr: IntruderEntity): void {
    const px = intr.x * this.scaleX;
    const py = intr.y * this.scaleY;
    const u = Math.min(this.scaleX, this.scaleY);
    const r = Math.max(4.4, u * 1.25);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(intr.angle);

    // Legs
    ctx.strokeStyle = '#6b1d1b';
    ctx.lineWidth = 1.1;
    for (const ox of [-r * 0.45, 0, r * 0.45]) {
      ctx.beginPath();
      ctx.moveTo(ox, -r * 0.65);
      ctx.lineTo(ox + r * 0.15, -r * 1.15);
      ctx.moveTo(ox, r * 0.65);
      ctx.lineTo(ox + r * 0.15, r * 1.15);
      ctx.stroke();
    }

    // Armored beetle shell
    ctx.fillStyle = '#7f1d1d';
    ctx.beginPath();
    ctx.ellipse(-r * 0.1, 0, r * 0.95, r * 0.68, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Wing seam
    ctx.beginPath();
    ctx.moveTo(-r * 0.95, 0);
    ctx.lineTo(r * 0.4, 0);
    ctx.strokeStyle = 'rgba(24, 8, 8, 0.7)';
    ctx.stroke();

    // Mandibles
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(r * 0.72, -r * 0.24);
    ctx.lineTo(r * 1.22, -r * 0.12);
    ctx.moveTo(r * 0.72, r * 0.24);
    ctx.lineTo(r * 1.22, r * 0.12);
    ctx.stroke();

    ctx.restore();

    // HP bar when damaged
    if (intr.hp < intr.maxHp) {
      const barW = r * 2.4;
      const frac = Math.max(0, intr.hp / intr.maxHp);
      ctx.fillStyle = 'rgba(15, 12, 10, 0.8)';
      ctx.fillRect(px - barW / 2, py - r - 6, barW, 3);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(px - barW / 2, py - r - 6, barW * frac, 3);
    }
  }

  private drawPackedAnt(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    isSoldier: boolean,
    cargoCode: number,
    stateCode: number,
    isSelected: boolean,
  ): void {
    const px = x * this.scaleX;
    const py = y * this.scaleY;
    const unit = Math.min(this.scaleX, this.scaleY);
    const bodyLen = Math.max(isSoldier ? 3.0 : 2.3, unit * (isSoldier ? 0.86 : 0.65));

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);

    let bodyColor = isSoldier ? '#d98c5f' : '#d6c3a5';
    let gasterColor = isSoldier ? '#7c3f23' : '#9b7b58';

    // State codes match STATE_TO_CODE (7=defending, 8=resting, 9=alarmed, 6=nursing, 11=moving_brood, 10=storing_seed, 12=drinking, 3=digging)
    if (stateCode === 7) {
      bodyColor = '#fb923c';
      gasterColor = '#b91c1c';
    } else if (stateCode === 9) {
      bodyColor = '#f87171';
      gasterColor = '#dc2626';
    } else if (stateCode === 8) {
      bodyColor = isSoldier ? '#a8704e' : '#a1907a';
      gasterColor = isSoldier ? '#5c311c' : '#6b5742';
    } else if (stateCode === 6 || stateCode === 11) {
      bodyColor = '#f5e1be';
      gasterColor = '#b79263';
    } else if (stateCode === 12) {
      bodyColor = '#bae6fd';
      gasterColor = '#0284c7';
    } else if (cargoCode === 1 || stateCode === 10) {
      bodyColor = '#f4d38c';
      gasterColor = '#c98a32';
    } else if (stateCode === 3 || cargoCode === 2) {
      bodyColor = '#d8b792';
      gasterColor = '#7d5a3b';
    }
    if (isSelected) {
      bodyColor = '#fff7e6';
      gasterColor = '#f59e0b';
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 0.8, bodyLen * 1.15, bodyLen * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = gasterColor;
    ctx.beginPath();
    ctx.ellipse(-bodyLen * 0.72, 0, bodyLen * 0.56, bodyLen * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.ellipse(0, 0, bodyLen * 0.38, bodyLen * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(bodyLen * 0.58, 0, bodyLen * (isSoldier ? 0.38 : 0.28), 0, Math.PI * 2);
    ctx.fill();

    if (isSoldier) {
      ctx.strokeStyle = '#fed7aa';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(bodyLen * 0.85, -bodyLen * 0.16);
      ctx.lineTo(bodyLen * 1.25, -bodyLen * 0.3);
      ctx.moveTo(bodyLen * 0.85, bodyLen * 0.16);
      ctx.lineTo(bodyLen * 1.25, bodyLen * 0.3);
      ctx.stroke();
    } else {
      ctx.strokeStyle = isSelected ? '#fde68a' : 'rgba(220, 198, 168, 0.65)';
      ctx.lineWidth = isSelected ? 1.1 : 0.7;
      ctx.beginPath();
      ctx.moveTo(bodyLen * 0.75, -bodyLen * 0.12);
      ctx.lineTo(bodyLen * 1.35, -bodyLen * 0.58);
      ctx.moveTo(bodyLen * 0.75, bodyLen * 0.12);
      ctx.lineTo(bodyLen * 1.35, bodyLen * 0.58);
      ctx.stroke();
    }

    if (cargoCode !== 0) {
      if (cargoCode === 4 || cargoCode === 5 || cargoCode === 6) {
        // Carried egg / larva / pupa in mandibles
        ctx.fillStyle = cargoCode === 4 ? '#faf6ed' : cargoCode === 5 ? '#fde6b8' : '#c89b62';
        ctx.beginPath();
        ctx.ellipse(
          bodyLen * 1.08,
          0,
          Math.max(1.4, bodyLen * 0.34),
          Math.max(1.9, bodyLen * 0.46),
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      } else {
        ctx.fillStyle =
          cargoCode === 1 ? '#e5c158' : cargoCode === 2 ? '#d49a62' : '#c7b8a3';
        ctx.beginPath();
        ctx.arc(bodyLen * 1.05, 0, Math.max(1.5, bodyLen * 0.36), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawSensoryOverlayCoords(
    ctx: CanvasRenderingContext2D,
    ant: AntAgent,
    reach: number,
    spread: number,
  ): void {
    const px = ant.x * this.scaleX;
    const py = ant.y * this.scaleY;
    const sensor = ant.lastSensor;

    ctx.save();

    const contactRx = 2.3 * this.scaleX;
    const contactRy = 2.3 * this.scaleY;
    ctx.beginPath();
    ctx.ellipse(px, py, contactRx, contactRy, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245, 232, 200, 0.45)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.ellipse(px, py, reach * 1.35 * this.scaleX, reach * 1.35 * this.scaleY, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245, 166, 35, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const tips = [
      {
        reading: sensor?.antennae.left,
        wx: ant.x + Math.cos(ant.angle - spread) * reach,
        wy: ant.y + Math.sin(ant.angle - spread) * reach,
      },
      {
        reading: sensor?.antennae.center,
        wx: ant.x + Math.cos(ant.angle) * (reach * 0.88),
        wy: ant.y + Math.sin(ant.angle) * (reach * 0.88),
      },
      {
        reading: sensor?.antennae.right,
        wx: ant.x + Math.cos(ant.angle + spread) * reach,
        wy: ant.y + Math.sin(ant.angle + spread) * reach,
      },
    ];

    for (const tip of tips) {
      const tx = tip.wx * this.scaleX;
      const ty = tip.wy * this.scaleY;

      let dotColor = 'rgba(214, 204, 190, 0.8)';
      if (tip.reading?.hasIntruder) {
        dotColor = '#dc2626';
      } else if (tip.reading?.isDirt) {
        dotColor = '#d49a62';
      } else if (tip.reading?.blocked) {
        dotColor = '#ef4444';
      } else if (tip.reading?.hasWater) {
        dotColor = '#38bdf8';
      } else if (tip.reading?.hasFood) {
        dotColor = '#84cc16';
      } else if (tip.reading?.hasStoredSeed) {
        dotColor = '#e5b94c';
      } else if (tip.reading?.hasBrood) {
        dotColor = '#fde6b8';
      } else if (tip.reading?.isNest) {
        dotColor = '#fbbf24';
      } else if ((tip.reading?.food ?? 0) > 0.02) {
        dotColor = '#f59e0b';
      } else if ((tip.reading?.dig ?? 0) > 0.02) {
        dotColor = '#34d399';
      } else if ((tip.reading?.home ?? 0) > 0.02) {
        dotColor = '#38bdf8';
      }

      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = 'rgba(245, 240, 230, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(tx, ty, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
      ctx.strokeStyle = '#171411';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawBrushPreview(ctx: CanvasRenderingContext2D, brush: BrushPreview): void {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      brush.worldX * this.scaleX,
      brush.worldY * this.scaleY,
      brush.radius * this.scaleX,
      brush.radius * this.scaleY,
      0,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle = brush.color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
