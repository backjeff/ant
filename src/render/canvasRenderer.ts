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

interface AntSpriteBank {
  workerWalkA: HTMLCanvasElement;
  workerWalkB: HTMLCanvasElement;
  workerRest: HTMLCanvasElement;
  workerAlarm: HTMLCanvasElement;
  majorWalkA: HTMLCanvasElement;
  majorWalkB: HTMLCanvasElement;
  majorRest: HTMLCanvasElement;
  majorAlarm: HTMLCanvasElement;
  queenWalkA: HTMLCanvasElement;
  queenWalkB: HTMLCanvasElement;
  queenRest: HTMLCanvasElement;
}

/**
 * High-performance Canvas 2D renderer for Formicarium (v0.9).
 *
 * Mobile-first optimizations for locked 60 FPS:
 * - Offscreen pre-rendered ant sprite bank (Worker/Major/Queen x 2 tripod walk frames + resting)
 * - Batched draw calls for granary seeds (2 calls total) and brood (3 calls total)
 * - Outworld seeds painted directly into the field pixel buffer (0 vector calls)
 * - Smart field refresh cadence (15-30 Hz field pixels while ants & zoom/pan run at 60 FPS)
 * - Pluggable themes: `cartoon` (lightweight default), `realistic_ytong`, and `telemetry_dark`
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

  private styleId: VisualStyleId = 'cartoon';
  private theme: RenderTheme = RENDER_THEMES.cartoon;
  private sprites: AntSpriteBank;

  private fieldDirty = true;
  private fieldFrameSkip = 0;
  private lastLayerKey = '';

  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private readonly minZoom = 1;
  private readonly maxZoom = 4.2;

  constructor(
    canvas: HTMLCanvasElement,
    worldWidth: number,
    worldHeight: number,
    initialStyle: VisualStyleId = 'cartoon',
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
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

    this.sprites = this.buildSpriteBank(this.theme);
    this.resize();
  }

  setStyle(styleId: VisualStyleId): void {
    if (this.styleId === styleId) return;
    this.styleId = styleId;
    this.theme = RENDER_THEMES[styleId];
    this.sprites = this.buildSpriteBank(this.theme);
    this.fieldDirty = true;
  }

  getStyle(): VisualStyleId {
    return this.styleId;
  }

  invalidateField(): void {
    this.fieldDirty = true;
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
    this.displayW = Math.max(280, Math.floor(rect.width));
    this.displayH = Math.max(180, Math.floor(rect.height));
    // Cap DPR at 1.5 on phones to cut mobile GPU fill-rate by ~44% with crisp visuals
    const maxDpr = this.displayW < 720 ? 1.5 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    this.canvas.width = Math.floor(this.displayW * this.dpr);
    this.canvas.height = Math.floor(this.displayH * this.dpr);

    this.scaleX = this.displayW / this.width;
    this.scaleY = this.displayH / this.height;
    this.clampCamera();
    this.fieldDirty = true;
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
    const terrainChanged = this.ensureWallAO(snap.terrain);
    const layerKey =
      `${layers.showHomePheromone ? 1 : 0}${layers.showFoodPheromone ? 1 : 0}` +
      `${layers.showDigPheromone ? 1 : 0}${layers.showBroodPheromone ? 1 : 0}` +
      `${layers.showAlarmPheromone ? 1 : 0}${layers.showHumidity ? 1 : 0}` +
      `${layers.showTemperature ? 1 : 0}${layers.showLight ? 1 : 0}`;
    if (layerKey !== this.lastLayerKey) {
      this.lastLayerKey = layerKey;
      this.fieldDirty = true;
    }

    const hasPheromonesOn =
      layers.showHomePheromone ||
      layers.showFoodPheromone ||
      layers.showDigPheromone ||
      layers.showBroodPheromone;
    const refreshPeriod = hasPheromonesOn ? 2 : 4;
    this.fieldFrameSkip++;

    if (this.fieldDirty || terrainChanged || this.fieldFrameSkip >= refreshPeriod) {
      this.fieldDirty = false;
      this.fieldFrameSkip = 0;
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
    }

    const animTick = Math.floor(performance.now() * 0.012);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.canvasBg;
    ctx.fillRect(0, 0, this.displayW, this.displayH);

    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);

    ctx.imageSmoothingEnabled = !this.theme.isCartoon;
    ctx.drawImage(this.fieldCanvas, 0, 0, this.displayW, this.displayH);

    if (snap.hasMicroclimate && this.theme.drawPhysicalFixtures) {
      this.drawFormicariumFixtures(ctx, snap.water);
    }

    if (!snap.hasMicroclimate) {
      this.drawNestRimCoords(ctx, snap.nestX, snap.nestY, snap.nestRadius);
    }

    this.drawStoredSeedsBatched(ctx, snap.storedSeeds);
    this.drawBroodBatched(ctx, snap.brood);
    this.drawQueenSprite(ctx, snap.queen, animTick);

    for (let i = 0; i < snap.intruders.length; i++) {
      this.drawIntruder(ctx, snap.intruders[i]);
    }

    const selId = snap.selectedAnt?.id ?? -1;
    const packed = snap.packedAnts;
    const unit = Math.min(this.scaleX, this.scaleY);
    const workerSize = Math.max(8.5, unit * 2.5);
    const majorSize = Math.max(11.0, unit * 3.25);

    for (let i = 0; i < snap.antCount; i++) {
      const base = i * ANT_PACK_STRIDE;
      const id = packed[base];
      const x = packed[base + 1];
      const y = packed[base + 2];
      const angle = packed[base + 3];
      const isSoldier = packed[base + 4] === 1;
      const cargoCode = packed[base + 5];
      const stateCode = packed[base + 6];
      this.drawAntSprite(
        ctx,
        id,
        x,
        y,
        angle,
        isSoldier,
        cargoCode,
        stateCode,
        id === selId,
        isSoldier ? majorSize : workerSize,
        animTick,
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

    const animTick = Math.floor(performance.now() * 0.012);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.canvasBg;
    ctx.fillRect(0, 0, this.displayW, this.displayH);

    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);

    ctx.imageSmoothingEnabled = !this.theme.isCartoon;
    ctx.drawImage(this.fieldCanvas, 0, 0, this.displayW, this.displayH);

    if (g.hasMicroclimate && this.theme.drawPhysicalFixtures) {
      this.drawFormicariumFixtures(ctx, g.water);
    }

    if (!g.hasMicroclimate) {
      this.drawNestRimCoords(ctx, world.nestX, world.nestY, world.nestRadius);
    }

    this.drawStoredSeedsBatched(ctx, g.storedSeeds);
    this.drawBroodBatched(ctx, world.brood);
    this.drawQueenSprite(ctx, world.queen, animTick);

    for (let i = 0; i < world.intruders.length; i++) {
      this.drawIntruder(ctx, world.intruders[i]);
    }

    const unit = Math.min(this.scaleX, this.scaleY);
    const workerSize = Math.max(8.5, unit * 2.5);
    const majorSize = Math.max(11.0, unit * 3.25);

    let selectedAnt: AntAgent | null = null;
    for (let i = 0; i < world.ants.length; i++) {
      const ant = world.ants[i];
      if (ant.id === selectedAntId) {
        selectedAnt = ant;
      }
      const isSoldier = ant.caste === 'soldier';
      this.drawAntSprite(
        ctx,
        ant.id,
        ant.x,
        ant.y,
        ant.angle,
        isSoldier,
        CARGO_TO_CODE[ant.cargo],
        STATE_TO_CODE[ant.state],
        ant.id === selectedAntId,
        isSoldier ? majorSize : workerSize,
        animTick,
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
   * Builds crisp pre-rendered offscreen ant sprites for the active theme.
   * Drawing 220 sprites via GPU `drawImage` is ~10x faster than vector paths on smartphones.
   */
  private buildSpriteBank(th: RenderTheme): AntSpriteBank {
    return {
      workerWalkA: this.createAntSprite(th, 'worker', 1, false, false),
      workerWalkB: this.createAntSprite(th, 'worker', -1, false, false),
      workerRest: this.createAntSprite(th, 'worker', 0, true, false),
      workerAlarm: this.createAntSprite(th, 'worker', 1, false, true),
      majorWalkA: this.createAntSprite(th, 'major', 1, false, false),
      majorWalkB: this.createAntSprite(th, 'major', -1, false, false),
      majorRest: this.createAntSprite(th, 'major', 0, true, false),
      majorAlarm: this.createAntSprite(th, 'major', 1, false, true),
      queenWalkA: this.createAntSprite(th, 'queen', 1, false, false),
      queenWalkB: this.createAntSprite(th, 'queen', -1, false, false),
      queenRest: this.createAntSprite(th, 'queen', 0, true, false),
    };
  }

  private createAntSprite(
    th: RenderTheme,
    kind: 'worker' | 'major' | 'queen',
    legPhase: number,
    isResting: boolean,
    isAlarmed: boolean,
  ): HTMLCanvasElement {
    const dim = kind === 'queen' ? 64 : 44;
    const c = document.createElement('canvas');
    c.width = dim;
    c.height = dim;
    const ctx = c.getContext('2d');
    if (!ctx) return c;

    const cx = dim * 0.5;
    const cy = dim * 0.5;
    const len = kind === 'queen' ? 14 : kind === 'major' ? 11.2 : 9.8;
    const isCartoon = th.isCartoon;

    ctx.save();
    ctx.translate(cx, cy);

    // Soft cast shadow
    ctx.fillStyle = th.isLightSubstrate ? 'rgba(22, 14, 8, 0.22)' : 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(0.6, 1.8, len * 1.16, len * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 6 tripod-gait legs
    const swing = isResting ? 0 : legPhase * 0.3;
    const reach = isResting ? len * 0.54 : len * 0.78;
    ctx.strokeStyle = th.workerLegs;
    ctx.lineWidth = isCartoon ? (kind === 'queen' ? 2.4 : 2.0) : kind === 'queen' ? 1.8 : 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    // Front pair
    ctx.moveTo(len * 0.26, -len * 0.14);
    ctx.lineTo(len * (0.55 + swing * 0.45), -reach);
    ctx.moveTo(len * 0.26, len * 0.14);
    ctx.lineTo(len * (0.55 - swing * 0.45), reach);
    // Middle pair
    ctx.moveTo(0, -len * 0.16);
    ctx.lineTo(len * (-swing * 0.45), -reach * 1.08);
    ctx.moveTo(0, len * 0.16);
    ctx.lineTo(len * (swing * 0.45), reach * 1.08);
    // Hind pair
    ctx.moveTo(-len * 0.2, -len * 0.14);
    ctx.lineTo(len * (-0.58 + swing * 0.45), -reach);
    ctx.moveTo(-len * 0.2, len * 0.14);
    ctx.lineTo(len * (-0.58 - swing * 0.45), reach);
    ctx.stroke();

    // Choose body colors
    let gasterColor =
      kind === 'queen'
        ? th.queenGaster
        : kind === 'major'
          ? th.majorGaster
          : isResting
            ? th.workerRestingGaster
            : th.workerGaster;
    let thoraxColor =
      kind === 'queen'
        ? th.queenThorax
        : kind === 'major'
          ? th.majorThorax
          : isResting
            ? th.workerRestingThorax
            : th.workerThorax;
    let headColor =
      kind === 'queen' ? th.queenHead : kind === 'major' ? th.majorHead : th.workerHead;

    if (isAlarmed) {
      headColor = '#e11d48';
      thoraxColor = '#dc2626';
      gasterColor = '#991b1b';
    }

    const outlineW = isCartoon ? (kind === 'queen' ? 2.1 : 1.7) : 1.0;

    // Gaster
    ctx.fillStyle = gasterColor;
    ctx.beginPath();
    ctx.ellipse(
      -len * 0.68,
      0,
      len * (kind === 'queen' ? 0.76 : 0.58),
      len * (kind === 'queen' ? 0.48 : 0.39),
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    if (isCartoon || kind === 'queen') {
      ctx.strokeStyle = th.antOutline;
      ctx.lineWidth = outlineW;
      ctx.stroke();
    }

    // Queen golden tergite stripes
    if (kind === 'queen') {
      ctx.strokeStyle = isCartoon ? '#f6c344' : 'rgba(210, 142, 62, 0.72)';
      ctx.lineWidth = isCartoon ? 2.1 : 1.5;
      ctx.beginPath();
      ctx.moveTo(-len * 0.86, -len * 0.36);
      ctx.lineTo(-len * 0.86, len * 0.36);
      ctx.moveTo(-len * 0.52, -len * 0.4);
      ctx.lineTo(-len * 0.52, len * 0.4);
      ctx.stroke();
    }

    // Gloss specular on gaster
    ctx.fillStyle = th.chitinSpecular;
    ctx.beginPath();
    ctx.ellipse(-len * 0.74, -len * 0.14, len * 0.25, len * 0.09, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Thorax
    ctx.fillStyle = thoraxColor;
    ctx.beginPath();
    ctx.ellipse(0.4, 0, len * 0.39, len * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
    if (isCartoon) {
      ctx.strokeStyle = th.antOutline;
      ctx.lineWidth = outlineW * 0.9;
      ctx.stroke();
    }

    // Head
    const headR = len * (kind === 'major' ? 0.45 : kind === 'queen' ? 0.34 : 0.32);
    ctx.fillStyle = headColor;
    ctx.beginPath();
    ctx.arc(len * 0.58, 0, headR, 0, Math.PI * 2);
    ctx.fill();
    if (isCartoon) {
      ctx.strokeStyle = th.antOutline;
      ctx.lineWidth = outlineW;
      ctx.stroke();
    }

    // Cute cartoon eyes OR subtle realistic gloss on head
    if (isCartoon) {
      const eyeX = len * 0.68;
      const eyeY = headR * 0.44;
      const eyeR = Math.max(1.3, headR * 0.28);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(eyeX, -eyeY, eyeR, 0, Math.PI * 2);
      ctx.arc(eyeX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#140c08';
      ctx.beginPath();
      ctx.arc(eyeX + eyeR * 0.25, -eyeY, eyeR * 0.55, 0, Math.PI * 2);
      ctx.arc(eyeX + eyeR * 0.25, eyeY, eyeR * 0.55, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = th.chitinSpecular;
      ctx.beginPath();
      ctx.arc(len * 0.52, -headR * 0.35, headR * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }

    // Antennae / Mandibles
    if (kind === 'major') {
      ctx.strokeStyle = th.isLightSubstrate ? '#26120c' : '#fed7aa';
      ctx.lineWidth = isCartoon ? 2.2 : 1.8;
      ctx.beginPath();
      ctx.moveTo(len * 0.88, -len * 0.2);
      ctx.lineTo(len * 1.28, -len * 0.32);
      ctx.moveTo(len * 0.88, len * 0.2);
      ctx.lineTo(len * 1.28, len * 0.32);
      ctx.stroke();
    } else {
      ctx.strokeStyle = th.isLightSubstrate ? th.antOutline : 'rgba(230, 210, 180, 0.8)';
      ctx.lineWidth = isCartoon ? 1.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(len * 0.8, -len * 0.14);
      ctx.lineTo(len * 1.38, -len * 0.54);
      ctx.moveTo(len * 0.8, len * 0.14);
      ctx.lineTo(len * 1.38, len * 0.54);
      ctx.stroke();
    }

    ctx.restore();
    return c;
  }

  /**
   * Computes 2.5D wall Ambient Occlusion & directional shadow only when terrain changes.
   */
  private ensureWallAO(terrain: Uint8Array): boolean {
    let hash = 2166136261;
    for (let i = 0; i < terrain.length; i += 7) {
      hash ^= terrain[i];
      hash = Math.imul(hash, 16777619);
    }
    if (hash === this.lastTerrainHash) return false;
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

        let drop = 0;
        if (terrain[idx - w] === wallKind) drop += 0.55;
        if (terrain[idx - 1] === wallKind) drop += 0.45;
        if (terrain[idx - w - 1] === wallKind) drop += 0.35;
        if (terrain[idx - 2 * w] === wallKind) drop += 0.24;
        if (terrain[idx - 2] === wallKind) drop += 0.18;
        sh[idx] = Math.min(1, drop);
      }
    }
    return true;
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
    const isCartoon = th.isCartoon;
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
      const strata = isCartoon ? 0 : Math.sin(y * 0.24) * 5 + Math.cos(y * 0.09) * 3;

      for (let x = 0; x < w; x++) {
        const idx = row + x;
        const p = idx * 4;
        const t = terrain[idx];
        const grain = isCartoon ? ((noise[idx] - 128) * 0.025) | 0 : ((noise[idx] - 128) * 0.085) | 0;

        if (t === wallKind) {
          const topOpen = y > 0 && terrain[idx - w] !== wallKind;
          const leftOpen = x > 0 && terrain[idx - 1] !== wallKind;
          const bottomOpen = y < h - 1 && terrain[idx + w] !== wallKind;
          const rightOpen = x < w - 1 && terrain[idx + 1] !== wallKind;

          if (isCartoon && (topOpen || leftOpen || bottomOpen || rightOpen)) {
            // Crisp dark-brown cartoon ink border along carved chamber walls!
            pixels[p] = 88;
            pixels[p + 1] = 58;
            pixels[p + 2] = 38;
            pixels[p + 3] = 255;
            continue;
          }

          const porePit =
            th.wallPorosity > 0
              ? pores[idx] > 232
                ? -18 * th.wallPorosity
                : pores[idx] < 16
                  ? 7 * th.wallPorosity
                  : 0
              : 0;

          let bevel = 0;
          if (bottomOpen || rightOpen) bevel += th.wallBevelLight * 0.72;
          if (topOpen || leftOpen) bevel -= th.wallBevelDark * 0.55;

          let wr = th.wallBase.r + grain + porePit + bevel;
          let wg = th.wallBase.g + grain + porePit + bevel;
          let wb = th.wallBase.b + grain * 0.9 + porePit * 0.9 + bevel;

          if (hasMicroclimate) {
            const hum = humidity[idx];
            if (isLightBg) {
              if (hum > 0.32) {
                const damp = Math.min(1, (hum - 0.32) / 0.64);
                wr = wr * (1 - damp * 0.28) - damp * 8;
                wg = wg * (1 - damp * 0.2) + damp * 2;
                wb = wb * (1 - damp * 0.1) + damp * 14;
              }
              const temp = temperature[idx];
              if (temp > 0.52) {
                const warm = Math.min(1, (temp - 0.52) / 0.48);
                wr += warm * 18;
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
          const rim = openAdj ? -16 : 0;
          const loosened = soil[idx] < 1.5 ? 12 : 0;

          pixels[p] = clampByte(th.dirtBase.r + strata + grain * 1.3 + rim + loosened);
          pixels[p + 1] = clampByte(th.dirtBase.g + strata * 0.72 + grain * 1.1 + rim + loosened * 0.7);
          pixels[p + 2] = clampByte(th.dirtBase.b + strata * 0.45 + grain * 0.9 + rim * 0.8 + loosened * 0.4);
          pixels[p + 3] = 255;
          continue;
        }

        if (t === nestKind) {
          const dx = x - nestX;
          const dy = y - nestY;
          const distNorm = Math.min(1, Math.sqrt(dx * dx + dy * dy) / nestRadius);
          const warmth = 1 - distNorm * 0.4;
          let nr = th.nestWarm.r * warmth + 30 + grain;
          let ng = th.nestWarm.g * warmth + 20 + grain * 0.8;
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
          r = chR * (1 - sunMix) + th.outworldFloor.r * sunMix + grain;
          g = chG * (1 - sunMix) + th.outworldFloor.g * sunMix + grain * 0.9;
          b = chB * (1 - sunMix) + th.outworldFloor.b * sunMix + grain * 0.8;

          const shade = Math.min(
            0.55,
            ao[idx] * th.ambientOcclusionStrength + dropSh[idx] * (isCartoon ? 0.16 : 0.34),
          );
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
              const a = lInt * 0.24;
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
          const shade = Math.min(0.4, ao[idx] * th.ambientOcclusionStrength + dropSh[idx] * 0.2);
          if (shade > 0.01) {
            r *= 1 - shade;
            g *= 1 - shade;
            b *= 1 - shade;
          }
        }

        // Freshwater pool
        if (water[idx] > 0.2) {
          r = r * 0.2 + 54;
          g = g * 0.2 + 158;
          b = b * 0.2 + 214;
        }

        // Debris / refuse husks
        const deb = debris[idx];
        if (deb > 0.1) {
          const dNorm = Math.min(1, deb / 5);
          const blend = 0.45 + 0.45 * dNorm;
          const dr = (isLightBg ? 104 : 148) + 24 * dNorm + grain;
          const dg = (isLightBg ? 80 : 112) + 20 * dNorm + grain;
          const db = (isLightBg ? 54 : 72) + 14 * dNorm;
          r = r * (1 - blend) + dr * blend;
          g = g * (1 - blend) + dg * blend;
          b = b * (1 - blend) + db * blend;
        }

        // Pheromones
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

        // Stored granary base tint
        if (storedSeeds[idx] > 0.05) {
          const sNorm = Math.min(1, storedSeeds[idx] / 6);
          const blend = 0.4 + 0.35 * sNorm;
          r = r * (1 - blend) + (214 + 28 * sNorm) * blend;
          g = g * (1 - blend) + (168 + 28 * sNorm) * blend;
          b = b * (1 - blend) + (62 + 14 * sNorm) * blend;
        }

        // Outworld harvestable seeds painted directly into field buffer (0 vector draw calls!)
        const foodAmt = food[idx];
        if (foodAmt > 0.05) {
          const fNorm = Math.min(1, foodAmt / 8);
          const blend = 0.58 + 0.42 * fNorm;
          if (hasMicroclimate) {
            // Varied golden/amber/brown seed-mix kernels in pixel buffer
            const speck = (pores[idx] & 3);
            const fr = (speck === 0 ? 198 : speck === 1 ? 156 : 226) + 18 * fNorm;
            const fg = (speck === 0 ? 152 : speck === 1 ? 114 : 184) + 20 * fNorm;
            const fb = (speck === 0 ? 62 : speck === 1 ? 46 : 74) + 10 * fNorm;
            r = r * (1 - blend) + fr * blend;
            g = g * (1 - blend) + fg * blend;
            b = b * (1 - blend) + fb * blend;
          } else {
            const fr = 104 + 44 * fNorm + grain;
            const fg = 176 + 52 * fNorm + grain;
            const fb = 68 + 20 * fNorm;
            r = r * (1 - blend) + fr * blend;
            g = g * (1 - blend) + fg * blend;
            b = b * (1 - blend) + fb * blend;
          }
        }

        pixels[p] = clampByte(r);
        pixels[p + 1] = clampByte(g);
        pixels[p + 2] = clampByte(b);
        pixels[p + 3] = 255;
      }
    }

    this.fieldCtx.putImageData(this.fieldImageData, 0, 0);
  }

  private drawFormicariumFixtures(ctx: CanvasRenderingContext2D, water: Float32Array): void {
    const sx = this.scaleX;
    const sy = this.scaleY;
    const isCartoon = this.theme.isCartoon;

    ctx.save();

    // 1. Acrylic divider & entrance tube rim
    const divX = 142.5 * sx;
    ctx.strokeStyle = isCartoon
      ? 'rgba(72, 50, 34, 0.7)'
      : this.theme.isLightSubstrate
        ? 'rgba(255, 252, 245, 0.55)'
        : 'rgba(210, 224, 236, 0.24)';
    ctx.lineWidth = Math.max(1.5, sx * 1.1);
    ctx.beginPath();
    ctx.moveTo(divX, 2 * sy);
    ctx.lineTo(divX, 62 * sy);
    ctx.moveTo(divX, 70 * sy);
    ctx.lineTo(divX, (this.height - 2) * sy);
    ctx.stroke();

    // 2. Hydration sponge on bottom-left wall
    const spX = 3.5 * sx;
    const spY = 85 * sy;
    const spW = 8.5 * sx;
    const spH = 25 * sy;
    ctx.fillStyle = isCartoon ? '#4ea8de' : 'rgba(62, 114, 152, 0.72)';
    ctx.strokeStyle = isCartoon ? '#1d4e78' : 'rgba(28, 64, 92, 0.72)';
    ctx.lineWidth = isCartoon ? 1.5 : 1;
    roundRect(ctx, spX, spY, spW, spH, 3);
    ctx.fill();
    ctx.stroke();

    // 3. Heating cable above Chamber C
    ctx.strokeStyle = isCartoon ? '#e76f51' : 'rgba(198, 76, 36, 0.68)';
    ctx.lineWidth = Math.max(2.2, sy * 1.15);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(52 * sx, 5.5 * sy);
    ctx.quadraticCurveTo(66 * sx, 8.8 * sy, 80 * sx, 5.5 * sy);
    ctx.stroke();

    // 4. Water test tube + cotton plug in Outworld
    if (water[66 * this.width + 182] > 0.2) {
      const tx = 178 * sx;
      const ty = 62 * sy;
      const tw = 16 * sx;
      const th = 8.5 * sy;

      ctx.fillStyle = 'rgba(20, 16, 12, 0.2)';
      roundRect(ctx, tx + 1, ty + 2, tw, th, th * 0.45);
      ctx.fill();

      ctx.fillStyle = isCartoon ? '#38bdf8' : 'rgba(56, 156, 212, 0.88)';
      roundRect(ctx, tx + tw * 0.34, ty + 0.8, tw * 0.64, th - 1.6, th * 0.4);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      roundRect(ctx, tx + 1, ty + 1, tw * 0.36, th - 2, 2.5);
      ctx.fill();

      ctx.strokeStyle = isCartoon ? '#1e3a5f' : 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = isCartoon ? 1.3 : 1.1;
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
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      nestX * this.scaleX,
      nestY * this.scaleY,
      nestRadius * this.scaleX,
      nestRadius * this.scaleY,
      0,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle = 'rgba(217, 155, 67, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Batched granary seed rendering: ONLY 2 GPU draw calls total (shadow/outline pass + gold fill pass).
   */
  private drawStoredSeedsBatched(ctx: CanvasRenderingContext2D, storedSeeds: Float32Array): void {
    const w = this.width;
    const h = this.height;
    const sx = this.scaleX;
    const sy = this.scaleY;
    const u = Math.min(sx, sy);
    const r = Math.max(1.5, u * 0.4);
    const outlineR = r + 0.65;

    // Collect active granary cells once
    const xs: number[] = [];
    const ys: number[] = [];
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        if (storedSeeds[row + x] >= 0.8) {
          xs.push((x + 0.5) * sx);
          ys.push((y + 0.5) * sy);
        }
      }
    }
    if (xs.length === 0) return;

    // Pass 1: crisp dark outline / shadow batch (1 fill call)
    ctx.fillStyle = 'rgba(64, 40, 12, 0.85)';
    ctx.beginPath();
    for (let i = 0; i < xs.length; i++) {
      const cx = xs[i];
      const cy = ys[i];
      ctx.moveTo(cx + outlineR, cy + 0.4);
      ctx.arc(cx, cy + 0.4, outlineR, 0, Math.PI * 2);
    }
    ctx.fill();

    // Pass 2: bright golden-wheat seed kernels batch (1 fill call)
    ctx.fillStyle = '#f6cf57';
    ctx.beginPath();
    for (let i = 0; i < xs.length; i++) {
      const cx = xs[i];
      const cy = ys[i];
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  /**
   * Batched brood rendering: 3 GPU draw calls total (eggs, larvae, pupae).
   */
  private drawBroodBatched(ctx: CanvasRenderingContext2D, brood: BroodEntity[]): void {
    if (brood.length === 0) return;
    const sx = this.scaleX;
    const sy = this.scaleY;
    const u = Math.min(sx, sy);

    // Eggs
    ctx.fillStyle = '#fcf9f0';
    ctx.beginPath();
    const eggR = Math.max(1.3, u * 0.28);
    for (let i = 0; i < brood.length; i++) {
      const b = brood[i];
      if (b.stage !== 'egg') continue;
      const px = b.x * sx;
      const py = b.y * sy;
      ctx.moveTo(px + eggR, py);
      ctx.arc(px, py, eggR, 0, Math.PI * 2);
    }
    ctx.fill();

    // Larvae
    ctx.fillStyle = '#fff0cf';
    ctx.beginPath();
    const larR = Math.max(1.8, u * 0.38);
    for (let i = 0; i < brood.length; i++) {
      const b = brood[i];
      if (b.stage !== 'larva') continue;
      const px = b.x * sx;
      const py = b.y * sy;
      ctx.moveTo(px + larR, py);
      ctx.arc(px, py, larR, 0, Math.PI * 2);
    }
    ctx.fill();

    // Pupae
    ctx.fillStyle = '#d4a668';
    ctx.beginPath();
    const pupR = Math.max(2.0, u * 0.44);
    for (let i = 0; i < brood.length; i++) {
      const b = brood[i];
      if (b.stage !== 'pupa') continue;
      const px = b.x * sx;
      const py = b.y * sy;
      ctx.moveTo(px + pupR, py);
      ctx.arc(px, py, pupR, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  private drawQueenSprite(ctx: CanvasRenderingContext2D, q: QueenEntity, animTick: number): void {
    const px = q.x * this.scaleX;
    const py = q.y * this.scaleY;
    const unit = Math.min(this.scaleX, this.scaleY);
    const size = Math.max(22, unit * 5.6);
    const half = size * 0.5;

    ctx.save();
    ctx.translate(px, py);

    if (q.isRelocating) {
      const invZ = 1 / Math.sqrt(this.zoom);
      ctx.beginPath();
      ctx.arc(0, 0, half * 0.9, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(235, 174, 72, 0.85)';
      ctx.lineWidth = 1.4 * invZ;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      const fontSize = Math.max(7.5, 9.5 * invZ);
      ctx.font = `600 ${fontSize}px Inter, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(19, 17, 15, 0.82)';
      const tagW = 84 * invZ;
      const tagH = 13 * invZ;
      ctx.fillRect(-tagW / 2, -half * 0.9 - tagH - 3, tagW, tagH);
      ctx.fillStyle = '#f5c76e';
      ctx.fillText('Rainha migrando', 0, -half * 0.9 - 5.5 * invZ);
    }

    ctx.rotate(q.angle);
    const sprite = q.isRelocating
      ? (animTick & 1) === 0
        ? this.sprites.queenWalkA
        : this.sprites.queenWalkB
      : this.sprites.queenRest;
    ctx.drawImage(sprite, -half, -half, size, size);
    ctx.restore();
  }

  private drawAntSprite(
    ctx: CanvasRenderingContext2D,
    id: number,
    x: number,
    y: number,
    angle: number,
    isSoldier: boolean,
    cargoCode: number,
    stateCode: number,
    isSelected: boolean,
    size: number,
    animTick: number,
  ): void {
    const px = x * this.scaleX;
    const py = y * this.scaleY;
    const half = size * 0.5;

    let sprite: HTMLCanvasElement;
    if (stateCode === 7 || stateCode === 9) {
      sprite = isSoldier ? this.sprites.majorAlarm : this.sprites.workerAlarm;
    } else if (stateCode === 8) {
      sprite = isSoldier ? this.sprites.majorRest : this.sprites.workerRest;
    } else {
      const phase = ((animTick + id) & 1) === 0;
      sprite = isSoldier
        ? phase
          ? this.sprites.majorWalkA
          : this.sprites.majorWalkB
        : phase
          ? this.sprites.workerWalkA
          : this.sprites.workerWalkB;
    }

    ctx.save();
    ctx.translate(px, py);

    if (isSelected) {
      ctx.beginPath();
      ctx.arc(0, 0, half * 0.95, 0, Math.PI * 2);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.4 / Math.sqrt(this.zoom);
      ctx.stroke();
    }

    ctx.rotate(angle);
    ctx.drawImage(sprite, -half, -half, size, size);

    if (cargoCode !== 0) {
      ctx.fillStyle =
        cargoCode === 1
          ? '#f6cf57'
          : cargoCode === 2
            ? '#c28550'
            : cargoCode === 3
              ? '#a1907a'
              : cargoCode === 4
                ? '#fcf9f0'
                : cargoCode === 5
                  ? '#fff0cf'
                  : '#d4a668';
      ctx.beginPath();
      ctx.arc(size * 0.28, 0, Math.max(1.5, size * 0.12), 0, Math.PI * 2);
      ctx.fill();
    }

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

    ctx.fillStyle = '#7f1d1d';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(-r * 0.1, 0, r * 0.95, r * 0.68, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#fca5a5';
    ctx.beginPath();
    ctx.moveTo(r * 0.72, -r * 0.24);
    ctx.lineTo(r * 1.22, -r * 0.12);
    ctx.moveTo(r * 0.72, r * 0.24);
    ctx.lineTo(r * 1.22, r * 0.12);
    ctx.stroke();

    ctx.restore();

    if (intr.hp < intr.maxHp) {
      const barW = r * 2.4;
      const frac = Math.max(0, intr.hp / intr.maxHp);
      ctx.fillStyle = 'rgba(15, 12, 10, 0.8)';
      ctx.fillRect(px - barW / 2, py - r - 6, barW, 3);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(px - barW / 2, py - r - 6, barW * frac, 3);
    }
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
      if (tip.reading?.hasIntruder) dotColor = '#dc2626';
      else if (tip.reading?.isDirt) dotColor = '#d49a62';
      else if (tip.reading?.blocked) dotColor = '#ef4444';
      else if (tip.reading?.hasWater) dotColor = '#38bdf8';
      else if (tip.reading?.hasFood) dotColor = '#84cc16';
      else if (tip.reading?.hasStoredSeed) dotColor = '#e5b94c';
      else if (tip.reading?.hasBrood) dotColor = '#fde6b8';
      else if (tip.reading?.isNest) dotColor = '#fbbf24';
      else if ((tip.reading?.food ?? 0) > 0.02) dotColor = '#f59e0b';
      else if ((tip.reading?.home ?? 0) > 0.02) dotColor = '#38bdf8';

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
