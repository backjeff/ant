import { ANT_PACK_STRIDE, CARGO_TO_CODE, STATE_TO_CODE, type WorldSnapshot } from '../sim/snapshot.ts';
import { Terrain, type AntAgent, type BroodEntity, type IntruderEntity, type QueenEntity } from '../sim/types.ts';
import type { AntColonyWorld } from '../sim/world.ts';
import { RENDER_THEMES, type RenderTheme, type VisualStyleId } from './themes.ts';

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

export interface CameraState {
  zoom: number;
  panX: number;
  panY: number;
}

/**
 * High-DPI Canvas 2D renderer for Formicarium (v0.8).
 *
 * Features:
 * - Pluggable visual theme engine (`realistic_ytong` macro 2.5D default + `telemetry_dark`)
 * - Lazy-cached 2.5D wall Ambient Occlusion & directional recessed chamber shadows
 * - Porous Ytong/gypsum plaster texture that naturally darkens when humid + sunlit Outworld sand
 * - Physical formicarium fixtures (hydration sponge, heat cable, glass water test tube + cotton, acrylic frame)
 * - Authentic Messor barbarus anatomy (glossy chitin, copper-red Major/Queen heads, 6 tripod-animated legs)
 * - Touch-first pinch-to-zoom & pan camera (1x..4.2x) with exact `clientToWorld` mapping
 */
export class FormicariumRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  private readonly fieldCanvas: HTMLCanvasElement;
  private readonly fieldCtx: CanvasRenderingContext2D;
  private readonly fieldImageData: ImageData;
  private readonly fieldPixels: Uint8ClampedArray;

  private readonly soilNoise: Uint8Array;
  private readonly poreNoise: Uint8Array;
  private readonly wallAO: Float32Array;
  private readonly wallShadow: Float32Array;
  private lastTerrainHash = -1;

  private readonly width: number;
  private readonly height: number;

  private displayW = 600;
  private displayH = 400;
  private scaleX = 1;
  private scaleY = 1;
  private dpr = 1;

  private styleId: VisualStyleId = 'realistic_ytong';
  private theme: RenderTheme = RENDER_THEMES.realistic_ytong;

  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private readonly minZoom = 1;
  private readonly maxZoom = 4.2;

  constructor(
    canvas: HTMLCanvasElement,
    worldWidth: number,
    worldHeight: number,
    initialStyle: VisualStyleId = 'realistic_ytong',
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = ctx;
    this.width = worldWidth;
    this.height = worldHeight;
    this.styleId = initialStyle;
    this.theme = RENDER_THEMES[initialStyle];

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

    const size = worldWidth * worldHeight;
    this.soilNoise = new Uint8Array(size);
    this.poreNoise = new Uint8Array(size);
    this.wallAO = new Float32Array(size);
    this.wallShadow = new Float32Array(size);

    let h = 0x811c9dc5;
    for (let i = 0; i < size; i++) {
      h ^= i;
      h = Math.imul(h, 0x01000193);
      this.soilNoise[i] = (h >>> 24) & 0xff;
      this.poreNoise[i] = (h >>> 16) & 0xff;
    }

    this.resize();
  }

  setStyle(styleId: VisualStyleId): void {
    this.styleId = styleId;
    this.theme = RENDER_THEMES[styleId];
  }

  getStyle(): VisualStyleId {
    return this.styleId;
  }

  getCamera(): CameraState {
    return { zoom: this.zoom, panX: this.panX, panY: this.panY };
  }

  resetCamera(): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
  }

  zoomAtClient(clientX: number, clientY: number, factor: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    return this.setZoomAroundPoint(cx, cy, this.zoom * factor);
  }

  zoomAtCenter(factor: number): number {
    return this.setZoomAroundPoint(this.displayW * 0.5, this.displayH * 0.5, this.zoom * factor);
  }

  panByDisplay(dx: number, dy: number): void {
    if (this.zoom <= 1.001) {
      this.panX = 0;
      this.panY = 0;
      return;
    }
    this.panX += dx;
    this.panY += dy;
    this.clampCamera();
  }

  private setZoomAroundPoint(cx: number, cy: number, nextZoom: number): number {
    const clamped = Math.max(this.minZoom, Math.min(this.maxZoom, nextZoom));
    const ratio = clamped / this.zoom;
    this.panX = cx - (cx - this.panX) * ratio;
    this.panY = cy - (cy - this.panY) * ratio;
    this.zoom = clamped;
    this.clampCamera();
    return this.zoom;
  }

  private clampCamera(): void {
    if (this.zoom <= 1.001) {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      return;
    }
    const minPanX = this.displayW * (1 - this.zoom);
    const minPanY = this.displayH * (1 - this.zoom);
    this.panX = Math.max(minPanX, Math.min(0, this.panX));
    this.panY = Math.max(minPanY, Math.min(0, this.panY));
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.displayW = Math.max(280, Math.floor(rect.width));
    this.displayH = Math.max(180, Math.floor(rect.height));

    this.canvas.width = Math.floor(this.displayW * this.dpr);
    this.canvas.height = Math.floor(this.displayH * this.dpr);

    this.scaleX = this.displayW / this.width;
    this.scaleY = this.displayH / this.height;
    this.clampCamera();
  }

  clientToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const localX = (clientX - rect.left - this.panX) / this.zoom;
    const localY = (clientY - rect.top - this.panY) / this.zoom;
    const relX = localX / Math.max(1, this.displayW);
    const relY = localY / Math.max(1, this.displayH);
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
    this.ensureWallAO(snap.terrain);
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

    const animTime = performance.now() * 0.001;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.canvasBg;
    ctx.fillRect(0, 0, this.displayW, this.displayH);

    // Apply camera pan & zoom transform
    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fieldCanvas, 0, 0, this.displayW, this.displayH);

    if (snap.hasMicroclimate && this.theme.drawPhysicalFixtures) {
      this.drawFormicariumFixtures(ctx, snap.water, animTime);
    }

    if (!snap.hasMicroclimate) {
      this.drawNestRimCoords(ctx, snap.nestX, snap.nestY, snap.nestRadius);
    }

    this.drawOutworldSeeds(ctx, snap.food, snap.hasMicroclimate);
    this.drawStoredSeeds(ctx, snap.storedSeeds);

    for (let i = 0; i < snap.brood.length; i++) {
      this.drawBrood(ctx, snap.brood[i]);
    }

    this.drawQueen(ctx, snap.queen, animTime);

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
      this.drawPackedAnt(
        ctx,
        id,
        x,
        y,
        angle,
        isSoldier,
        cargoCode,
        stateCode,
        id === selId,
        animTime,
      );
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
    this.ensureWallAO(g.terrain);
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

    const animTime = performance.now() * 0.001;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.canvasBg;
    ctx.fillRect(0, 0, this.displayW, this.displayH);

    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fieldCanvas, 0, 0, this.displayW, this.displayH);

    if (g.hasMicroclimate && this.theme.drawPhysicalFixtures) {
      this.drawFormicariumFixtures(ctx, g.water, animTime);
    }

    if (!g.hasMicroclimate) {
      this.drawNestRimCoords(ctx, world.nestX, world.nestY, world.nestRadius);
    }

    this.drawOutworldSeeds(ctx, g.food, g.hasMicroclimate);
    this.drawStoredSeeds(ctx, g.storedSeeds);

    for (let i = 0; i < world.brood.length; i++) {
      this.drawBrood(ctx, world.brood[i]);
    }

    this.drawQueen(ctx, world.queen, animTime);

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
        ant.id,
        ant.x,
        ant.y,
        ant.angle,
        ant.caste === 'soldier',
        CARGO_TO_CODE[ant.cargo],
        STATE_TO_CODE[ant.state],
        ant.id === selectedAntId,
        animTime,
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

  /**
   * Computes 2.5D wall Ambient Occlusion and top-left directional drop shadows
   * lazily whenever terrain geometry changes (zero per-frame overhead during simulation).
   */
  private ensureWallAO(terrain: Uint8Array): void {
    let hash = 2166136261;
    for (let i = 0; i < terrain.length; i += 7) {
      hash ^= terrain[i];
      hash = Math.imul(hash, 16777619);
    }
    if (hash === this.lastTerrainHash) return;
    this.lastTerrainHash = hash;

    const w = this.width;
    const h = this.height;
    const ao = this.wallAO;
    const sh = this.wallShadow;
    const wallKind = Terrain.Wall;
    const dirtKind = Terrain.Dirt;

    ao.fill(0);
    sh.fill(0);

    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      for (let x = 2; x < w - 2; x++) {
        const idx = row + x;
        const t = terrain[idx];
        if (t === wallKind || t === dirtKind) continue;

        // Soft radial ambient occlusion from nearby walls (radius 2)
        let occ = 0;
        if (terrain[idx - 1] === wallKind) occ += 0.34;
        if (terrain[idx + 1] === wallKind) occ += 0.28;
        if (terrain[idx - w] === wallKind) occ += 0.36;
        if (terrain[idx + w] === wallKind) occ += 0.24;
        if (terrain[idx - w - 1] === wallKind) occ += 0.18;
        if (terrain[idx - w + 1] === wallKind) occ += 0.14;
        if (terrain[idx + w - 1] === wallKind) occ += 0.14;
        if (terrain[idx + w + 1] === wallKind) occ += 0.1;

        if (terrain[idx - 2] === wallKind) occ += 0.12;
        if (terrain[idx + 2] === wallKind) occ += 0.08;
        if (terrain[idx - 2 * w] === wallKind) occ += 0.14;
        if (terrain[idx + 2 * w] === wallKind) occ += 0.08;

        ao[idx] = Math.min(1, occ);

        // Directional top-left shadow cast into carved chambers (2.5D recessed depth)
        let drop = 0;
        if (terrain[idx - w] === wallKind) drop += 0.55;
        if (terrain[idx - 1] === wallKind) drop += 0.45;
        if (terrain[idx - w - 1] === wallKind) drop += 0.35;
        if (terrain[idx - 2 * w] === wallKind) drop += 0.25;
        if (terrain[idx - 2] === wallKind) drop += 0.2;
        if (terrain[idx - 2 * w - 1] === wallKind) drop += 0.15;
        sh[idx] = Math.min(1, drop);
      }
    }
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
    const pores = this.poreNoise;
    const ao = this.wallAO;
    const dropSh = this.wallShadow;
    const th = this.theme;
    const isLightBg = th.isLightSubstrate;
    const pAlpha = th.pheromoneAlpha;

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
        const grain = ((noise[idx] - 128) * 0.085) | 0;

        if (t === wallKind) {
          const topOpen = y > 0 && terrain[idx - w] !== wallKind;
          const leftOpen = x > 0 && terrain[idx - 1] !== wallKind;
          const bottomOpen = y < h - 1 && terrain[idx + w] !== wallKind;
          const rightOpen = x < w - 1 && terrain[idx + 1] !== wallKind;

          // Ytong micro-pores (small air pits characteristic of cellular concrete/plaster)
          const porePit = pores[idx] > 232 ? -18 * th.wallPorosity : pores[idx] < 16 ? 7 * th.wallPorosity : 0;

          let bevel = 0;
          // Light comes from top-left: bottom/right edges next to recessed chambers catch bright rim highlight
          if (bottomOpen || rightOpen) bevel += th.wallBevelLight * 0.72;
          if (topOpen || leftOpen) bevel -= th.wallBevelDark * 0.55;

          let wr = th.wallBase.r + grain * 1.1 + porePit + bevel;
          let wg = th.wallBase.g + grain * 1.05 + porePit + bevel;
          let wb = th.wallBase.b + grain * 0.95 + porePit * 0.9 + bevel;

          if (hasMicroclimate) {
            const hum = humidity[idx];
            if (isLightBg) {
              // Real porous Ytong darkening when absorbing moisture from the sponge!
              if (hum > 0.30) {
                const damp = Math.min(1, (hum - 0.30) / 0.65);
                wr = wr * (1 - damp * 0.30) - damp * 8;
                wg = wg * (1 - damp * 0.24);
                wb = wb * (1 - damp * 0.15) + damp * 6;
              }
              const temp = temperature[idx];
              if (temp > 0.52) {
                const warm = Math.min(1, (temp - 0.52) / 0.48);
                wr += warm * 16;
                wg += warm * 2;
                wb -= warm * 10;
              }
              if (showHumidity && hum > 0.28) {
                const hInt = Math.min(1, (hum - 0.28) / 0.72) * 0.32;
                wr = wr * (1 - hInt) + 38 * hInt;
                wg = wg * (1 - hInt) + 122 * hInt;
                wb = wb * (1 - hInt) + 206 * hInt;
              }
              if (showTemperature && temp > 0.38) {
                const tInt = Math.min(1, (temp - 0.38) / 0.62) * 0.34;
                wr = wr * (1 - tInt) + 225 * tInt;
                wg = wg * (1 - tInt) + 86 * tInt;
                wb = wb * (1 - tInt) + 28 * tInt;
              }
            } else {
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
          const rim = openAdj ? -14 : 0;
          const loosened = soil[idx] < 1.5 ? 12 : 0;

          pixels[p] = clampByte(th.dirtBase.r + strata + grain * 1.4 + rim + loosened);
          pixels[p + 1] = clampByte(th.dirtBase.g + strata * 0.72 + grain * 1.15 + rim + loosened * 0.7);
          pixels[p + 2] = clampByte(th.dirtBase.b + strata * 0.45 + grain * 0.9 + rim * 0.8 + loosened * 0.4);
          pixels[p + 3] = 255;
          continue;
        }

        if (t === nestKind) {
          const dx = x - nestX;
          const dy = y - nestY;
          const distNorm = Math.min(1, Math.sqrt(dx * dx + dy * dy) / nestRadius);
          const warmth = 1 - distNorm * 0.42;
          let nr = th.nestWarm.r * warmth + 32 + grain;
          let ng = th.nestWarm.g * warmth + 22 + grain * 0.8;
          let nb = th.nestWarm.b * warmth + 14 + grain * 0.5;
          if (showBrood && broodP[idx] > 0.01) {
            const bv = Math.min(1, Math.pow(broodP[idx], 0.7)) * pAlpha;
            nr += bv * 52;
            ng += bv * 42;
            nb += bv * 26;
          }
          if (showAlarm && alarm[idx] > 0.01) {
            const av = Math.min(1, Math.pow(alarm[idx], 0.65));
            nr += av * 130;
            ng -= av * 22;
            nb -= av * 18;
          }
          pixels[p] = clampByte(nr);
          pixels[p + 1] = clampByte(ng);
          pixels[p + 2] = clampByte(nb);
          pixels[p + 3] = 255;
          continue;
        }

        // Floor cell: blend between recessed covered chamber (dry/wet) and sunlit sandy Outworld
        let r: number;
        let g: number;
        let b: number;

        if (hasMicroclimate) {
          const lum = light[idx];
          const hum = humidity[idx];
          const wetMix = Math.max(0, Math.min(1, (hum - 0.28) / 0.55));
          const chR = th.chamberFloorDry.r * (1 - wetMix) + th.chamberFloorWet.r * wetMix;
          const chG = th.chamberFloorDry.g * (1 - wetMix) + th.chamberFloorWet.g * wetMix;
          const chB = th.chamberFloorDry.b * (1 - wetMix) + th.chamberFloorWet.b * wetMix;

          const sunMix = Math.max(0, Math.min(1, (lum - 0.22) / 0.72));
          r = chR * (1 - sunMix) + th.outworldFloor.r * sunMix + grain * (0.9 + sunMix * 0.45);
          g = chG * (1 - sunMix) + th.outworldFloor.g * sunMix + grain * (0.85 + sunMix * 0.4);
          b = chB * (1 - sunMix) + th.outworldFloor.b * sunMix + grain * (0.75 + sunMix * 0.3);

          // Apply 2.5D recessed chamber Ambient Occlusion + directional wall drop shadow
          const shade = Math.min(0.62, ao[idx] * th.ambientOcclusionStrength + dropSh[idx] * 0.34);
          if (shade > 0.01) {
            const keep = 1 - shade;
            r *= keep;
            g *= keep;
            b *= keep;
          }

          if (showHumidity && hum > 0.26) {
            const hInt = Math.min(1, (hum - 0.26) / 0.74);
            if (isLightBg) {
              const a = hInt * 0.34;
              r = r * (1 - a) + 32 * a;
              g = g * (1 - a) + 124 * a;
              b = b * (1 - a) + 208 * a;
            } else {
              r += hInt * 6;
              g += hInt * 54;
              b += hInt * 108;
            }
          }

          if (showTemperature && temperature[idx] > 0.36) {
            const tInt = Math.min(1, (temperature[idx] - 0.36) / 0.64);
            if (isLightBg) {
              const a = tInt * 0.38;
              r = r * (1 - a) + 224 * a;
              g = g * (1 - a) + 84 * a;
              b = b * (1 - a) + 26 * a;
            } else {
              r += tInt * 116;
              g += tInt * 36;
              b += tInt * 6;
            }
          }

          if (showLight && lum > 0.25) {
            const lInt = Math.min(1, (lum - 0.25) / 0.75);
            if (isLightBg) {
              const a = lInt * 0.26;
              r = r * (1 - a) + 255 * a;
              g = g * (1 - a) + 244 * a;
              b = b * (1 - a) + 168 * a;
            } else {
              r += lInt * 48;
              g += lInt * 44;
              b += lInt * 18;
            }
          }
        } else {
          r = th.chamberFloorDry.r + grain;
          g = th.chamberFloorDry.g + grain * 0.85;
          b = th.chamberFloorDry.b + grain * 0.7;
          const shade = Math.min(0.45, ao[idx] * th.ambientOcclusionStrength + dropSh[idx] * 0.22);
          if (shade > 0.01) {
            r *= 1 - shade;
            g *= 1 - shade;
            b *= 1 - shade;
          }
        }

        // Freshwater drinking pool base tint
        const waterAmt = water[idx];
        if (waterAmt > 0.2) {
          r = r * 0.22 + 52 + grain * 0.4;
          g = g * 0.22 + 148 + grain * 0.6;
          b = b * 0.22 + 196 + grain * 0.7;
        }

        // Refuse / husks / excavated dirt debris mounds
        const deb = debris[idx];
        if (deb > 0.1) {
          const dNorm = Math.min(1, deb / 5);
          const blend = 0.42 + 0.48 * dNorm;
          const dr = (isLightBg ? 108 : 148) + 28 * dNorm + grain * 1.4;
          const dg = (isLightBg ? 84 : 112) + 22 * dNorm + grain * 1.1;
          const db = (isLightBg ? 56 : 72) + 16 * dNorm + grain * 0.8;
          r = r * (1 - blend) + dr * blend;
          g = g * (1 - blend) + dg * blend;
          b = b * (1 - blend) + db * blend;
        }

        // Pheromone overlays (natural pigment blend on light Ytong, luminous additive on dark telemetry)
        if (showHome && home[idx] > 0.01) {
          const intensity = Math.min(1, Math.pow(home[idx], 0.74));
          if (isLightBg) {
            const a = intensity * 0.28 * pAlpha;
            r = r * (1 - a) + 34 * a;
            g = g * (1 - a) + 128 * a;
            b = b * (1 - a) + 178 * a;
          } else {
            r += intensity * 18;
            g += intensity * 84;
            b += intensity * 116;
          }
        }

        if (showFood && foodP[idx] > 0.01) {
          const intensity = Math.min(1, Math.pow(foodP[idx], 0.68));
          if (isLightBg) {
            const a = intensity * 0.42 * pAlpha;
            r = r * (1 - a) + 216 * a;
            g = g * (1 - a) + 126 * a;
            b = b * (1 - a) + 18 * a;
          } else {
            r += intensity * 195;
            g += intensity * 124;
            b += intensity * 18;
          }
        }

        if (showDig && digP[idx] > 0.01) {
          const intensity = Math.min(1, Math.pow(digP[idx], 0.68));
          if (isLightBg) {
            const a = intensity * 0.36 * pAlpha;
            r = r * (1 - a) + 26 * a;
            g = g * (1 - a) + 158 * a;
            b = b * (1 - a) + 108 * a;
          } else {
            r += intensity * 38;
            g += intensity * 165;
            b += intensity * 118;
          }
        }

        if (showBrood && broodP[idx] > 0.015) {
          const intensity = Math.min(1, Math.pow(broodP[idx], 0.7));
          if (isLightBg) {
            const a = intensity * 0.32 * pAlpha;
            r = r * (1 - a) + 240 * a;
            g = g * (1 - a) + 214 * a;
            b = b * (1 - a) + 162 * a;
          } else {
            r += intensity * 110;
            g += intensity * 88;
            b += intensity * 62;
          }
        }

        if (showAlarm && alarm[idx] > 0.015) {
          const intensity = Math.min(1, Math.pow(alarm[idx], 0.65));
          if (isLightBg) {
            const a = intensity * 0.55;
            r = r * (1 - a) + 212 * a;
            g = g * (1 - a) + 42 * a;
            b = b * (1 - a) + 34 * a;
          } else {
            r += intensity * 210;
            g += intensity * 36;
            b += intensity * 28;
          }
        }

        // Subtle warm base under granaries & outworld food (crisp kernels drawn on top!)
        if (storedSeeds[idx] > 0.05) {
          const sNorm = Math.min(1, storedSeeds[idx] / 6);
          const blend = 0.35 + 0.35 * sNorm;
          r = r * (1 - blend) + (192 + 30 * sNorm) * blend;
          g = g * (1 - blend) + (152 + 28 * sNorm) * blend;
          b = b * (1 - blend) + (68 + 16 * sNorm) * blend;
        }

        if (!hasMicroclimate && food[idx] > 0.05) {
          const fNorm = Math.min(1, food[idx] / 8);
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

  /**
   * Draws realistic physical formicarium hardware:
   * - Porous hydration sponge pad on left wall
   * - Subtle copper heating cable along top edge
   * - Acrylic glass divider + transparent entrance tube bridge
   * - Glass water test tube with damp white cotton plug in Outworld
   */
  private drawFormicariumFixtures(
    ctx: CanvasRenderingContext2D,
    water: Float32Array,
    animTime: number,
  ): void {
    const sx = this.scaleX;
    const sy = this.scaleY;

    ctx.save();

    // 1. Acrylic / glass divider rim separating covered Ytong nest (x=141) from sunlit Outworld (x=145)
    const divX = 142.5 * sx;
    ctx.strokeStyle = this.theme.isLightSubstrate
      ? 'rgba(255, 252, 245, 0.55)'
      : 'rgba(210, 224, 236, 0.24)';
    ctx.lineWidth = Math.max(1.5, sx * 1.1);
    ctx.beginPath();
    ctx.moveTo(divX, 2 * sy);
    ctx.lineTo(divX, 62 * sy);
    ctx.moveTo(divX, 70 * sy);
    ctx.lineTo(divX, (this.height - 2) * sy);
    ctx.stroke();

    // Transparent acrylic connecting tube highlights at entrance (x: 132..146, y: 63..69)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(132 * sx, 63.2 * sy);
    ctx.lineTo(146 * sx, 63.2 * sy);
    ctx.moveTo(132 * sx, 69.2 * sy);
    ctx.lineTo(146 * sx, 69.2 * sy);
    ctx.stroke();

    // 2. Hydration sponge reservoir on bottom-left wall (x ~ 8, y ~ 98)
    const spX = 3.5 * sx;
    const spY = 85 * sy;
    const spW = 8.5 * sx;
    const spH = 25 * sy;
    ctx.fillStyle = this.theme.isLightSubstrate ? 'rgba(62, 114, 152, 0.68)' : 'rgba(56, 132, 196, 0.45)';
    ctx.strokeStyle = 'rgba(28, 64, 92, 0.72)';
    ctx.lineWidth = 1;
    roundRect(ctx, spX, spY, spW, spH, 3);
    ctx.fill();
    ctx.stroke();

    // Subtle sponge pores
    ctx.fillStyle = 'rgba(186, 224, 248, 0.36)';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(spX + spW * (0.3 + (i % 2) * 0.4), spY + spH * (0.14 + i * 0.14), Math.max(1, sx * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Discreet embedded heating cable above Chamber C (x: 52..80, y ~ 5.5)
    ctx.strokeStyle = this.theme.isLightSubstrate
      ? 'rgba(198, 76, 36, 0.65)'
      : 'rgba(249, 115, 22, 0.6)';
    ctx.lineWidth = Math.max(2, sy * 1.15);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(52 * sx, 5.5 * sy);
    ctx.quadraticCurveTo(66 * sx, 8.8 * sy, 80 * sx, 5.5 * sy);
    ctx.stroke();

    // 4. Glass water test tube + cotton plug at Outworld water zone (182, 66)
    const hasDefaultWater = water[66 * this.width + 182] > 0.2;
    if (hasDefaultWater) {
      const tx = 178 * sx;
      const ty = 62 * sy;
      const tw = 16 * sx;
      const th = 8.5 * sy;

      // Tube shadow
      ctx.fillStyle = 'rgba(20, 16, 12, 0.22)';
      roundRect(ctx, tx + 1, ty + 2, tw, th, th * 0.45);
      ctx.fill();

      // Water column inside right half of glass test tube
      const waterGrad = ctx.createLinearGradient(tx, ty, tx, ty + th);
      waterGrad.addColorStop(0, 'rgba(126, 206, 244, 0.85)');
      waterGrad.addColorStop(0.55, 'rgba(52, 152, 208, 0.88)');
      waterGrad.addColorStop(1, 'rgba(32, 108, 164, 0.92)');
      ctx.fillStyle = waterGrad;
      roundRect(ctx, tx + tw * 0.34, ty + 0.8, tw * 0.64, th - 1.6, th * 0.4);
      ctx.fill();

      // Damp fluffy white cotton plug at the drinking mouth (left end of tube)
      ctx.fillStyle = 'rgba(246, 248, 250, 0.92)';
      roundRect(ctx, tx + 1, ty + 1, tw * 0.36, th - 2, 2.5);
      ctx.fill();
      ctx.fillStyle = 'rgba(166, 212, 238, 0.42)';
      ctx.fillRect(tx + tw * 0.24, ty + 1.2, tw * 0.12, th - 2.4);

      // Subtle animated water shimmer
      const shimmerX = tx + tw * (0.55 + Math.sin(animTime * 2.2) * 0.08);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(shimmerX, ty + 1.8, tw * 0.22, 1.3);

      // Glass tube outline + top specular streak
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = 1.1;
      roundRect(ctx, tx, ty, tw, th, th * 0.45);
      ctx.stroke();
    }

    ctx.restore();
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
   * Renders Outworld harvestable seeds in naturalistic mixed-seed hues (canary, flax, millet)
   * when running in microclimate formicarium mode.
   */
  private drawOutworldSeeds(
    ctx: CanvasRenderingContext2D,
    food: Float32Array,
    hasMicroclimate: boolean,
  ): void {
    if (!hasMicroclimate) return;
    const w = this.width;
    const h = this.height;
    const sx = this.scaleX;
    const sy = this.scaleY;
    const u = Math.min(sx, sy);
    const rx = Math.max(1.3, u * 0.36);
    const ry = Math.max(0.85, u * 0.22);

    ctx.save();
    ctx.lineWidth = 0.55;
    ctx.strokeStyle = 'rgba(54, 38, 18, 0.72)';

    const palette = ['#d4a44a', '#a87638', '#e2c574', '#8e6b3a', '#c9933b'];

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const amt = food[row + x];
        if (amt < 0.8) continue;

        const cx = (x + 0.5) * sx;
        const cy = (y + 0.5) * sy;
        const kernels = amt >= 6 ? 2 : 1;

        for (let k = 0; k < kernels; k++) {
          const hash = (x * 19 + y * 31 + k * 7) & 31;
          const ox = k === 0 ? ((hash & 3) - 1.5) * rx * 0.3 : -rx * 0.5;
          const oy = k === 0 ? (((hash >> 2) & 3) - 1.5) * ry * 0.3 : ry * 0.5;
          const rot = (hash % 10) * 0.32;

          ctx.fillStyle = palette[hash % palette.length];
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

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
    const ry = Math.max(0.95, u * 0.25);

    ctx.save();
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = 'rgba(66, 42, 12, 0.82)';

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const amt = storedSeeds[row + x];
        if (amt < 0.8) continue;

        const cx = (x + 0.5) * sx;
        const cy = (y + 0.5) * sy;
        const kernels = amt >= 4 ? 3 : amt >= 2 ? 2 : 1;

        for (let k = 0; k < kernels; k++) {
          const ox = k === 0 ? 0 : k === 1 ? rx * 0.62 : -rx * 0.58;
          const oy = k === 0 ? 0 : k === 1 ? ry * 0.62 : -ry * 0.52;
          const rot = ((x * 13 + y * 7 + k * 5) % 10) * 0.31;

          // Subtle seed shadow
          ctx.fillStyle = 'rgba(20, 14, 8, 0.28)';
          ctx.beginPath();
          ctx.ellipse(cx + ox + 0.5, cy + oy + 0.7, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = k === 0 ? '#f4cd60' : k === 1 ? '#dfa935' : '#c98e2c';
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

    // Subtle soft shadow under brood
    ctx.fillStyle = 'rgba(18, 14, 10, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0.5, 0.8, Math.max(1.4, u * 0.35), Math.max(0.9, u * 0.22), 0.2, 0, Math.PI * 2);
    ctx.fill();

    if (b.stage === 'egg') {
      ctx.fillStyle = '#fcf9f0';
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1.3, u * 0.28), Math.max(0.9, u * 0.2), 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(145, 130, 108, 0.45)';
      ctx.lineWidth = 0.45;
      ctx.stroke();
    } else if (b.stage === 'larva') {
      ctx.fillStyle = b.hunger > 0.55 ? '#fff0cf' : '#f4ead2';
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2.0, u * 0.44), Math.max(1.25, u * 0.27), -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(120, 92, 58, 0.52)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#d4a668';
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2.2, u * 0.5), Math.max(1.35, u * 0.3), 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(72, 46, 22, 0.65)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawQueen(ctx: CanvasRenderingContext2D, q: QueenEntity, animTime: number): void {
    const px = q.x * this.scaleX;
    const py = q.y * this.scaleY;
    const unit = Math.min(this.scaleX, this.scaleY);
    const len = Math.max(5.5, unit * 1.56);
    const th = this.theme;
    const legSwing = q.isRelocating ? Math.sin(animTime * 14) * 0.32 : 0;

    ctx.save();
    ctx.translate(px, py);

    // Subtle visual ring + crisp micro-label while the Queen is actively migrating to a better chamber
    if (q.isRelocating) {
      ctx.beginPath();
      ctx.arc(0, 0, len * 1.85, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(235, 174, 72, 0.82)';
      ctx.lineWidth = 1.4 / Math.sqrt(this.zoom);
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      const fontSize = Math.max(7.5, 9.5 / Math.sqrt(this.zoom));
      ctx.font = `600 ${fontSize}px Inter, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(19, 17, 15, 0.82)';
      const tagW = 84 / Math.sqrt(this.zoom);
      const tagH = 13 / Math.sqrt(this.zoom);
      ctx.fillRect(-tagW / 2, -len * 1.85 - tagH - 3, tagW, tagH);
      ctx.fillStyle = '#f5c76e';
      ctx.fillText('Rainha migrando', 0, -len * 1.85 - 5.5 / Math.sqrt(this.zoom));
    }

    ctx.rotate(q.angle);

    // Soft cast shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0.6, 1.5, len * 1.24, len * 0.56, 0, 0, Math.PI * 2);
    ctx.fill();

    // 6 articulated legs (tripod gait while migrating)
    ctx.strokeStyle = th.workerLegs;
    ctx.lineWidth = Math.max(0.85, len * 0.11);
    ctx.beginPath();
    // Front pair
    ctx.moveTo(len * 0.28, -len * 0.16);
    ctx.lineTo(len * (0.62 + legSwing * 0.45), -len * 0.72);
    ctx.moveTo(len * 0.28, len * 0.16);
    ctx.lineTo(len * (0.62 - legSwing * 0.45), len * 0.72);
    // Middle pair
    ctx.moveTo(len * 0.05, -len * 0.2);
    ctx.lineTo(len * (0.04 - legSwing * 0.5), -len * 0.82);
    ctx.moveTo(len * 0.05, len * 0.2);
    ctx.lineTo(len * (0.04 + legSwing * 0.5), len * 0.82);
    // Hind pair
    ctx.moveTo(-len * 0.18, -len * 0.18);
    ctx.lineTo(len * (-0.58 + legSwing * 0.5), -len * 0.78);
    ctx.moveTo(-len * 0.18, len * 0.18);
    ctx.lineTo(len * (-0.58 - legSwing * 0.5), len * 0.78);
    ctx.stroke();

    // Glossy regal gaster (abdomen)
    ctx.fillStyle = th.queenGaster;
    ctx.beginPath();
    ctx.ellipse(-len * 0.68, 0, len * 0.74, len * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle tergite amber/bronze bands
    ctx.strokeStyle = th.isLightSubstrate ? 'rgba(182, 118, 56, 0.55)' : '#df9a3b';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-len * 0.84, -len * 0.34);
    ctx.lineTo(-len * 0.84, len * 0.34);
    ctx.moveTo(-len * 0.52, -len * 0.38);
    ctx.lineTo(-len * 0.52, len * 0.38);
    ctx.stroke();

    // Chitin gloss specular reflection on gaster
    ctx.fillStyle = th.chitinSpecular;
    ctx.beginPath();
    ctx.ellipse(-len * 0.74, -len * 0.16, len * 0.34, len * 0.11, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Thorax
    ctx.fillStyle = th.queenThorax;
    ctx.beginPath();
    ctx.ellipse(len * 0.12, 0, len * 0.4, len * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head (deep copper-red on Messor barbarus Queen)
    ctx.fillStyle = th.queenHead;
    ctx.beginPath();
    ctx.arc(len * 0.64, 0, len * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = th.chitinSpecular;
    ctx.beginPath();
    ctx.arc(len * 0.58, -len * 0.1, len * 0.09, 0, Math.PI * 2);
    ctx.fill();

    // Animated antennae
    const antWave = Math.sin(animTime * 9) * 0.08;
    ctx.strokeStyle = th.isLightSubstrate ? 'rgba(54, 34, 24, 0.82)' : 'rgba(245, 222, 179, 0.85)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(len * 0.84, -len * 0.12);
    ctx.lineTo(len * 1.36, -len * (0.48 + antWave));
    ctx.moveTo(len * 0.84, len * 0.12);
    ctx.lineTo(len * 1.36, len * (0.48 - antWave));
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
    id: number,
    x: number,
    y: number,
    angle: number,
    isSoldier: boolean,
    cargoCode: number,
    stateCode: number,
    isSelected: boolean,
    animTime: number,
  ): void {
    const px = x * this.scaleX;
    const py = y * this.scaleY;
    const unit = Math.min(this.scaleX, this.scaleY);
    const bodyLen = Math.max(isSoldier ? 3.1 : 2.35, unit * (isSoldier ? 0.88 : 0.66));
    const th = this.theme;
    const isResting = stateCode === 8;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);

    let bodyColor = isSoldier ? th.majorThorax : th.workerThorax;
    let gasterColor = isSoldier ? th.majorGaster : th.workerGaster;
    let headColor = isSoldier ? th.majorHead : th.workerHead;

    // Subtle biological/state accents while preserving authentic Messor barbarus colors in realistic mode
    if (stateCode === 7 || stateCode === 9) {
      headColor = '#dc2626';
      if (!th.isLightSubstrate) {
        bodyColor = stateCode === 7 ? '#fb923c' : '#f87171';
        gasterColor = '#b91c1c';
      }
    } else if (isResting) {
      if (!isSoldier) {
        bodyColor = th.workerRestingThorax;
        gasterColor = th.workerRestingGaster;
      }
    } else if (!th.isLightSubstrate) {
      if (stateCode === 6 || stateCode === 11) {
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
    }

    if (isSelected) {
      ctx.beginPath();
      ctx.arc(0, 0, bodyLen * 1.9, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
      ctx.lineWidth = 1.2 / Math.sqrt(this.zoom);
      ctx.stroke();
    }

    // Soft ground drop shadow
    ctx.fillStyle = th.isLightSubstrate ? 'rgba(20, 14, 10, 0.24)' : 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(0.4, 0.9, bodyLen * 1.18, bodyLen * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 6 tripod-gait animated legs (calm & tucked when resting!)
    const swing = isResting ? 0 : Math.sin(animTime * 24 + id * 1.73) * 0.34;
    const legReach = isResting ? bodyLen * 0.56 : bodyLen * 0.74;
    ctx.strokeStyle = th.workerLegs;
    ctx.lineWidth = Math.max(0.55, bodyLen * 0.14);
    ctx.beginPath();
    // Front pair
    ctx.moveTo(bodyLen * 0.24, -bodyLen * 0.14);
    ctx.lineTo(bodyLen * (0.48 + swing * 0.45), -legReach);
    ctx.moveTo(bodyLen * 0.24, bodyLen * 0.14);
    ctx.lineTo(bodyLen * (0.48 - swing * 0.45), legReach);
    // Middle pair
    ctx.moveTo(0, -bodyLen * 0.16);
    ctx.lineTo(bodyLen * (-swing * 0.48), -legReach * 1.08);
    ctx.moveTo(0, bodyLen * 0.16);
    ctx.lineTo(bodyLen * (swing * 0.48), legReach * 1.08);
    // Hind pair
    ctx.moveTo(-bodyLen * 0.22, -bodyLen * 0.14);
    ctx.lineTo(bodyLen * (-0.55 + swing * 0.45), -legReach);
    ctx.moveTo(-bodyLen * 0.22, bodyLen * 0.14);
    ctx.lineTo(bodyLen * (-0.55 - swing * 0.45), legReach);
    ctx.stroke();

    // Gaster (abdomen)
    ctx.fillStyle = gasterColor;
    ctx.beginPath();
    ctx.ellipse(-bodyLen * 0.72, 0, bodyLen * 0.58, bodyLen * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();

    // Thorax
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.ellipse(0, 0, bodyLen * 0.38, bodyLen * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head (signature broad copper-red head on Messor barbarus Majors!)
    ctx.fillStyle = headColor;
    ctx.beginPath();
    ctx.arc(bodyLen * 0.58, 0, bodyLen * (isSoldier ? 0.42 : 0.29), 0, Math.PI * 2);
    ctx.fill();

    // Glossy chitin specular highlights (especially crisp when zoomed in!)
    if (this.zoom >= 1.2 || th.isLightSubstrate) {
      ctx.fillStyle = th.chitinSpecular;
      ctx.beginPath();
      ctx.ellipse(-bodyLen * 0.78, -bodyLen * 0.13, bodyLen * 0.24, bodyLen * 0.09, -0.15, 0, Math.PI * 2);
      ctx.fill();
      if (isSoldier || this.zoom >= 1.6) {
        ctx.beginPath();
        ctx.arc(bodyLen * 0.54, -bodyLen * 0.12, bodyLen * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Antennae / Major mandibles
    const antWave = isResting ? 0 : Math.sin(animTime * 15 + id) * 0.12;
    if (isSoldier) {
      ctx.strokeStyle = th.isLightSubstrate ? '#2b1610' : '#fed7aa';
      ctx.lineWidth = Math.max(0.8, bodyLen * 0.18);
      ctx.beginPath();
      ctx.moveTo(bodyLen * 0.88, -bodyLen * 0.18);
      ctx.lineTo(bodyLen * 1.26, -bodyLen * 0.28);
      ctx.moveTo(bodyLen * 0.88, bodyLen * 0.18);
      ctx.lineTo(bodyLen * 1.26, bodyLen * 0.28);
      ctx.stroke();
    } else {
      ctx.strokeStyle = isSelected
        ? '#f59e0b'
        : th.isLightSubstrate
          ? 'rgba(42, 30, 22, 0.72)'
          : 'rgba(220, 198, 168, 0.65)';
      ctx.lineWidth = isSelected ? 1.0 : 0.65;
      ctx.beginPath();
      ctx.moveTo(bodyLen * 0.76, -bodyLen * 0.12);
      ctx.lineTo(bodyLen * 1.36, -bodyLen * (0.56 + antWave));
      ctx.moveTo(bodyLen * 0.76, bodyLen * 0.12);
      ctx.lineTo(bodyLen * 1.36, bodyLen * (0.56 - antWave));
      ctx.stroke();
    }

    // Carried cargo in mandibles (golden seed, dirt grain, husk, egg, larva, pupa)
    if (cargoCode !== 0) {
      if (cargoCode === 4 || cargoCode === 5 || cargoCode === 6) {
        ctx.fillStyle = cargoCode === 4 ? '#fcf9f0' : cargoCode === 5 ? '#fff0cf' : '#d4a668';
        ctx.strokeStyle = 'rgba(72, 46, 22, 0.65)';
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.ellipse(
          bodyLen * 1.1,
          0,
          Math.max(1.4, bodyLen * 0.34),
          Math.max(1.9, bodyLen * 0.46),
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle =
          cargoCode === 1 ? '#f4c956' : cargoCode === 2 ? '#b87d4b' : '#9c8c78';
        ctx.strokeStyle = 'rgba(54, 34, 12, 0.78)';
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.ellipse(
          bodyLen * 1.08,
          0,
          Math.max(1.6, bodyLen * 0.42),
          Math.max(1.2, bodyLen * 0.28),
          0.3,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.stroke();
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
    const invZoom = 1 / Math.sqrt(this.zoom);

    ctx.save();

    const contactRx = 2.3 * this.scaleX;
    const contactRy = 2.3 * this.scaleY;
    ctx.beginPath();
    ctx.ellipse(px, py, contactRx, contactRy, 0, 0, Math.PI * 2);
    ctx.strokeStyle = this.theme.isLightSubstrate
      ? 'rgba(34, 24, 16, 0.45)'
      : 'rgba(245, 232, 200, 0.45)';
    ctx.lineWidth = 1 * invZoom;
    ctx.setLineDash([3, 3]);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.ellipse(px, py, reach * 1.35 * this.scaleX, reach * 1.35 * this.scaleY, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(217, 138, 28, 0.55)';
    ctx.lineWidth = 1.2 * invZoom;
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

      let dotColor = 'rgba(214, 204, 190, 0.9)';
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
      ctx.strokeStyle = this.theme.isLightSubstrate
        ? 'rgba(34, 24, 16, 0.55)'
        : 'rgba(245, 240, 230, 0.55)';
      ctx.lineWidth = 1 * invZoom;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(tx, ty, 3.4 * invZoom, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
      ctx.strokeStyle = '#171411';
      ctx.lineWidth = 1 * invZoom;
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
    ctx.lineWidth = 1.5 / Math.sqrt(this.zoom);
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
