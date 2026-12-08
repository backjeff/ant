export type VisualStyleId = 'realistic_ytong' | 'telemetry_dark';

export interface VisualStyleMeta {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly description: string;
}

export const VISUAL_STYLES: readonly VisualStyleMeta[] = [
  {
    id: 'realistic_ytong',
    label: 'Realista (Ytong / Macro)',
    description: 'Bloco de gesso poroso 2.5D, areia clara, umidade visível e Messor barbarus realistas.',
  },
  {
    id: 'telemetry_dark',
    label: 'Telemetria Escura',
    description: 'Alto contraste científico para análise de feromônios e gradientes.',
  },
] as const;

export interface RgbTuple {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * Pluggable visual theme definition for `FormicariumRenderer`.
 * Designed so additional styles (scientific atlas, pixel art HD, etc.)
 * can be dropped in cleanly without changing simulation logic.
 */
export interface RenderTheme {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly isLightSubstrate: boolean;
  readonly canvasBg: string;

  // Labyrinth plaster/rock wall palette
  readonly wallBase: RgbTuple;
  readonly wallBevelLight: number;
  readonly wallBevelDark: number;
  readonly wallPorosity: number;

  // Interior covered chamber floor vs bright sunlit Outworld sand
  readonly chamberFloorDry: RgbTuple;
  readonly chamberFloorWet: RgbTuple;
  readonly outworldFloor: RgbTuple;
  readonly ambientOcclusionStrength: number;

  // Classic excavatable dirt & nest colors
  readonly dirtBase: RgbTuple;
  readonly nestWarm: RgbTuple;

  // Ant anatomy colors (Messor barbarus realistic vs high-contrast dark mode)
  readonly workerThorax: string;
  readonly workerGaster: string;
  readonly workerHead: string;
  readonly workerLegs: string;
  readonly workerRestingThorax: string;
  readonly workerRestingGaster: string;

  readonly majorThorax: string;
  readonly majorGaster: string;
  readonly majorHead: string;

  readonly queenGaster: string;
  readonly queenThorax: string;
  readonly queenHead: string;
  readonly chitinSpecular: string;

  // Pheromone overlay intensity multiplier (subtle in realistic mode, vivid in telemetry)
  readonly pheromoneAlpha: number;
  readonly drawPhysicalFixtures: boolean;
}

export const RENDER_THEMES: Record<VisualStyleId, RenderTheme> = {
  realistic_ytong: {
    id: 'realistic_ytong',
    label: 'Realista (Ytong / Macro)',
    isLightSubstrate: true,
    canvasBg: '#b8ae9e',

    // Warm porous Ytong / carved gypsum plaster block
    wallBase: { r: 196, g: 186, b: 170 },
    wallBevelLight: 24,
    wallBevelDark: 34,
    wallPorosity: 1.0,

    // Recessed warm carved stone floor (darkens naturally where damp!)
    chamberFloorDry: { r: 122, g: 109, b: 94 },
    chamberFloorWet: { r: 74, g: 68, b: 64 },
    // Sunlit fine desert sand in the Outworld
    outworldFloor: { r: 214, g: 198, b: 168 },
    ambientOcclusionStrength: 0.42,

    dirtBase: { r: 112, g: 82, b: 56 },
    nestWarm: { r: 132, g: 96, b: 62 },

    // Authentic Messor barbarus coloration: glossy dark brown-black body,
    // signature reddish-copper head on Majors & Queen!
    workerThorax: '#2d211b',
    workerGaster: '#171210',
    workerHead: '#38251d',
    workerLegs: 'rgba(38, 28, 22, 0.85)',
    workerRestingThorax: '#3d3129',
    workerRestingGaster: '#251e1a',

    majorThorax: '#382118',
    majorGaster: '#191210',
    majorHead: '#96311c',

    queenGaster: '#18110e',
    queenThorax: '#4a1f15',
    queenHead: '#8a2b19',
    chitinSpecular: 'rgba(255, 245, 232, 0.42)',

    pheromoneAlpha: 0.58,
    drawPhysicalFixtures: true,
  },

  telemetry_dark: {
    id: 'telemetry_dark',
    label: 'Telemetria Escura',
    isLightSubstrate: false,
    canvasBg: '#171411',

    wallBase: { r: 66, g: 63, b: 60 },
    wallBevelLight: 14,
    wallBevelDark: 12,
    wallPorosity: 0.4,

    chamberFloorDry: { r: 27, g: 23, b: 19 },
    chamberFloorWet: { r: 22, g: 28, b: 36 },
    outworldFloor: { r: 54, g: 46, b: 35 },
    ambientOcclusionStrength: 0.25,

    dirtBase: { r: 86, g: 62, b: 42 },
    nestWarm: { r: 96, g: 62, b: 36 },

    workerThorax: '#d6c3a5',
    workerGaster: '#9b7b58',
    workerHead: '#e2d2b8',
    workerLegs: 'rgba(220, 198, 168, 0.72)',
    workerRestingThorax: '#a1907a',
    workerRestingGaster: '#6b5742',

    majorThorax: '#d98c5f',
    majorGaster: '#7c3f23',
    majorHead: '#e89968',

    queenGaster: '#5a2e16',
    queenThorax: '#c8843b',
    queenHead: '#e4ad63',
    chitinSpecular: 'rgba(255, 248, 235, 0.28)',

    pheromoneAlpha: 1.0,
    drawPhysicalFixtures: true,
  },
};
