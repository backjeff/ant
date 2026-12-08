export type VisualStyleId = 'cartoon' | 'realistic_ytong' | 'telemetry_dark';

export interface VisualStyleMeta {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly description: string;
}

export const VISUAL_STYLES: readonly VisualStyleMeta[] = [
  {
    id: 'cartoon',
    label: 'Cartoon (Leve)',
    description: 'Visual ilustrado colorido com contornos nítidos, formigas expressivas e performance máxima.',
  },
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
 */
export interface RenderTheme {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly isLightSubstrate: boolean;
  readonly isCartoon: boolean;
  readonly canvasBg: string;

  // Labyrinth plaster/rock/clay wall palette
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

  // Ant sprite anatomy colors
  readonly antOutline: string;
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

  readonly pheromoneAlpha: number;
  readonly drawPhysicalFixtures: boolean;
}

export const RENDER_THEMES: Record<VisualStyleId, RenderTheme> = {
  cartoon: {
    id: 'cartoon',
    label: 'Cartoon (Leve)',
    isLightSubstrate: true,
    isCartoon: true,
    canvasBg: '#d4a373',

    // Clean warm terracotta/clay labyrinth walls (flat & crisp, zero noisy grain)
    wallBase: { r: 194, g: 148, b: 108 },
    wallBevelLight: 20,
    wallBevelDark: 38,
    wallPorosity: 0,

    // Cozy cartoon tunnel floor (dry tan -> cool wet slate-brown)
    chamberFloorDry: { r: 120, g: 92, b: 68 },
    chamberFloorWet: { r: 74, g: 88, b: 104 },
    // Bright cheerful sandy-cream Outworld
    outworldFloor: { r: 242, g: 224, b: 184 },
    ambientOcclusionStrength: 0.28,

    dirtBase: { r: 138, g: 96, b: 62 },
    nestWarm: { r: 162, g: 112, b: 68 },

    // High-readability cartoon Messor barbarus with crisp dark ink outlines
    antOutline: '#1c120d',
    workerThorax: '#5e3422',
    workerGaster: '#3a1f14',
    workerHead: '#743e27',
    workerLegs: '#2a160e',
    workerRestingThorax: '#7a5946',
    workerRestingGaster: '#573d2f',

    majorThorax: '#6c2c1b',
    majorGaster: '#381911',
    majorHead: '#c94324',

    queenGaster: '#36180f',
    queenThorax: '#8c311b',
    queenHead: '#c94524',
    chitinSpecular: 'rgba(255, 250, 235, 0.55)',

    pheromoneAlpha: 0.52,
    drawPhysicalFixtures: true,
  },

  realistic_ytong: {
    id: 'realistic_ytong',
    label: 'Realista (Ytong / Macro)',
    isLightSubstrate: true,
    isCartoon: false,
    canvasBg: '#b8ae9e',

    wallBase: { r: 196, g: 186, b: 170 },
    wallBevelLight: 24,
    wallBevelDark: 34,
    wallPorosity: 1.0,

    chamberFloorDry: { r: 122, g: 109, b: 94 },
    chamberFloorWet: { r: 74, g: 68, b: 64 },
    outworldFloor: { r: 214, g: 198, b: 168 },
    ambientOcclusionStrength: 0.42,

    dirtBase: { r: 112, g: 82, b: 56 },
    nestWarm: { r: 132, g: 96, b: 62 },

    antOutline: 'rgba(18, 12, 9, 0.75)',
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
    isCartoon: false,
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

    antOutline: 'rgba(15, 11, 8, 0.7)',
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
