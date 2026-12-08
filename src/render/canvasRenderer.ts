import { Terrain, type AntAgent } from '../sim/types.ts';
import type { AntColonyWorld } from '../sim/world.ts';

export interface RenderLayers {
  showHomePheromone: boolean;
  showFoodPheromone: boolean;
  showDigPheromone: boolean;
  showAlarmPheromone: boolean;
  showAntSensors: boolean;
}

export interface BrushPreview {
  worldX: number;
  worldY: number;
  radius: number;
  color: string;
}

/**
 * High-DPI Canvas 2D renderer for the digital formicarium (v0.2).
 * Renders stratified excavatable earth, basalt rock, loose spoil mounds,
 * 4 pheromone layers, articulated ants with carried food/dirt, and live local sensors.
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

    // Pre-bake deterministic organic earth & mineral grain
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
    const displayW = Math.max(320, Math.floor(rect.width));
    const displayH = Math.max(220, Math.floor(rect.height));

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

  render(
    world: AntColonyWorld,
    layers: RenderLayers,
    selectedAntId: number | null,
    brush: BrushPreview | null,
  ): void {
    this.updateFieldBuffer(world, layers);

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const displayW = this.width * this.scaleX;
    const displayH = this.height * this.scaleY;

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fieldCanvas, 0, 0, displayW, displayH);

    this.drawNestRim(ctx, world);

    let selectedAnt: AntAgent | null = null;
    for (let i = 0; i < world.ants.length; i++) {
      const ant = world.ants[i];
      if (ant.id === selectedAntId) {
        selectedAnt = ant;
      }
      this.drawAnt(ctx, ant, ant.id === selectedAntId);
    }

    if (selectedAnt && layers.showAntSensors) {
      this.drawSensoryOverlay(ctx, world, selectedAnt);
    }

    if (brush) {
      this.drawBrushPreview(ctx, brush);
    }

    ctx.restore();
  }

  private updateFieldBuffer(world: AntColonyWorld, layers: RenderLayers): void {
    const grid = world.grid;
    const w = this.width;
    const h = this.height;
    const pixels = this.fieldPixels;
    const terrain = grid.terrain;
    const soil = grid.soil;
    const food = grid.food;
    const debris = grid.debris;
    const home = grid.home;
    const foodP = grid.foodPheromone;
    const digP = grid.digPheromone;
    const alarm = grid.alarm;
    const noise = this.soilNoise;

    const showHome = layers.showHomePheromone;
    const showFood = layers.showFoodPheromone;
    const showDig = layers.showDigPheromone;
    const showAlarm = layers.showAlarmPheromone;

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
          // Cool slate-basalt stone
          const topOpen = y > 0 && terrain[idx - w] !== wallKind;
          const leftOpen = x > 0 && terrain[idx - 1] !== wallKind;
          const bottomOpen = y < h - 1 && terrain[idx + w] !== wallKind;
          let bevel = 0;
          if (topOpen || leftOpen) bevel += 14;
          if (bottomOpen) bevel -= 10;

          pixels[p] = clampByte(66 + grain * 1.3 + bevel);
          pixels[p + 1] = clampByte(63 + grain * 1.2 + bevel);
          pixels[p + 2] = clampByte(60 + grain * 1.1 + bevel);
          pixels[p + 3] = 255;
          continue;
        }

        if (t === dirtKind) {
          // Stratified compact loam/clay soil with carved-edge rim shading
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
          const dx = x - world.nestX;
          const dy = y - world.nestY;
          const distNorm = Math.min(1, Math.sqrt(dx * dx + dy * dy) / world.nestRadius);
          const warmth = 1 - distNorm * 0.45;
          pixels[p] = clampByte(96 * warmth + 32 + grain);
          pixels[p + 1] = clampByte(62 * warmth + 22 + grain * 0.8);
          pixels[p + 2] = clampByte(36 * warmth + 14 + grain * 0.5);
          pixels[p + 3] = 255;
          continue;
        }

        // Open tunnel / surface ground
        let r = 27 + grain;
        let g = 23 + grain * 0.85;
        let b = 19 + grain * 0.7;

        // Loose excavated dirt / debris spoil mounds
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

        if (showHome) {
          const hv = home[idx];
          if (hv > 0.008) {
            const intensity = Math.min(1, Math.pow(hv, 0.72));
            r += intensity * 18;
            g += intensity * 84;
            b += intensity * 116;
          }
        }

        if (showFood) {
          const fv = foodP[idx];
          if (fv > 0.008) {
            const intensity = Math.min(1, Math.pow(fv, 0.65));
            r += intensity * 195;
            g += intensity * 124;
            b += intensity * 18;
          }
        }

        if (showDig) {
          const dv = digP[idx];
          if (dv > 0.008) {
            const intensity = Math.min(1, Math.pow(dv, 0.68));
            r += intensity * 38;
            g += intensity * 165;
            b += intensity * 118;
          }
        }

        if (showAlarm) {
          const av = alarm[idx];
          if (av > 0.01) {
            const intensity = Math.min(1, Math.pow(av, 0.65));
            r += intensity * 210;
            g += intensity * 36;
            b += intensity * 28;
          }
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

  private drawNestRim(ctx: CanvasRenderingContext2D, world: AntColonyWorld): void {
    const cx = world.nestX * this.scaleX;
    const cy = world.nestY * this.scaleY;
    const rx = world.nestRadius * this.scaleX;
    const ry = world.nestRadius * this.scaleY;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(217, 155, 67, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.34, ry * 0.34, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(38, 22, 11, 0.55)';
    ctx.fill();
    ctx.restore();
  }

  private drawAnt(ctx: CanvasRenderingContext2D, ant: AntAgent, isSelected: boolean): void {
    const px = ant.x * this.scaleX;
    const py = ant.y * this.scaleY;
    const unit = Math.min(this.scaleX, this.scaleY);
    const bodyLen = Math.max(2.3, unit * 0.65);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ant.angle);

    let bodyColor = '#d6c3a5';
    let gasterColor = '#9b7b58';
    if (ant.state === 'alarmed') {
      bodyColor = '#f87171';
      gasterColor = '#dc2626';
    } else if (ant.cargo === 'food') {
      bodyColor = '#f4d38c';
      gasterColor = '#c98a32';
    } else if (ant.state === 'digging' || ant.cargo === 'dirt') {
      bodyColor = '#d8b792';
      gasterColor = '#7d5a3b';
    } else if (ant.state === 'following_food') {
      bodyColor = '#e7c998';
      gasterColor = '#b48347';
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
    ctx.arc(bodyLen * 0.58, 0, bodyLen * 0.28, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = isSelected ? '#fde68a' : 'rgba(220, 198, 168, 0.65)';
    ctx.lineWidth = isSelected ? 1.1 : 0.7;
    ctx.beginPath();
    ctx.moveTo(bodyLen * 0.75, -bodyLen * 0.12);
    ctx.lineTo(bodyLen * 1.35, -bodyLen * 0.58);
    ctx.moveTo(bodyLen * 0.75, bodyLen * 0.12);
    ctx.lineTo(bodyLen * 1.35, bodyLen * 0.58);
    ctx.stroke();

    // Visible carried cargo in mandibles (green food seed, ochre clay pebble, or pale debris)
    if (ant.cargo !== 'none') {
      ctx.fillStyle =
        ant.cargo === 'food' ? '#9be15d' : ant.cargo === 'dirt' ? '#d49a62' : '#d6c7b2';
      ctx.beginPath();
      ctx.arc(bodyLen * 1.05, 0, Math.max(1.5, bodyLen * 0.36), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawSensoryOverlay(
    ctx: CanvasRenderingContext2D,
    world: AntColonyWorld,
    ant: AntAgent,
  ): void {
    const px = ant.x * this.scaleX;
    const py = ant.y * this.scaleY;
    const reach = world.config.antennaReach;
    const spread = world.config.antennaAngle;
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
      if (tip.reading?.isDirt) {
        dotColor = '#d49a62';
      } else if (tip.reading?.blocked) {
        dotColor = '#ef4444';
      } else if (tip.reading?.hasFood) {
        dotColor = '#84cc16';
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
