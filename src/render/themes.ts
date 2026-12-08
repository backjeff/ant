export type VisualStyleId = 'cartoon' | 'telemetry_dark';

export interface VisualStyleMeta {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly description: string;
}

export const VISUAL_STYLES: readonly VisualStyleMeta[] = [
  {
    id: 'cartoon',
    label: 'Cartoon',
    description: 'Visual 2D ilustrado colorido com contornos nítidos, formigas expressivas e performance máxima.',
  },
  {
    id: 'telemetry_dark',
    label: 'Telemetria Escura',
    description: 'Alto contraste científico 2D para análise de feromônios e gradientes.',
  },
] as const;

export interface RgbTuple {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * Pluggable lightweight 2D visual theme definition for `FormicariumRenderer`.
 */
export interface RenderTheme {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly isLightSubstrate: boolean;
  readonly isCartoon: boolean;
  readonly canvasBg: string;

  // Flat 2D labyrinth wall palette + crisp border
  readonly wallBase: RgbTuple;
  readonly wallBorder: RgbTuple;

  // Interior covered chamber floor vs bright sunlit Outworld sand
  readonly chamberFloorDry: RgbTuple;
  readonly chamberFloorWet: RgbTuple;
  readonly outworldFloor: RgbTuple;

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
    label: 'Cartoon',
    isLightSubstrate: true,
    isCartoon: true,
    canvasBg: '#d4a373',

    // Clean warm terracotta/clay labyrinth walls with dark-brown ink outline
    wallBase: { r: 194, g: 148, b: 108 },
    wallBorder: { r: 88, g: 58, b: 38 },

    // Cozy cartoon tunnel floor (dry tan -> cool wet slate-brown)
    chamberFloorDry: { r: 120, g: 92, b: 68 },
    chamberFloorWet: { r: 74, g: 88, b: 104 },
    // Bright cheerful sandy-cream Outworld
    outworldFloor: { r: 242, g: 224, b: 184 },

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

  telemetry_dark: {
    id: 'telemetry_dark',
    label: 'Telemetria Escura',
    isLightSubstrate: false,
    isCartoon: false,
    canvasBg: '#171411',

    wallBase: { r: 66, g: 63, b: 60 },
    wallBorder: { r: 98, g: 93, b: 86 },

    chamberFloorDry: { r: 27, g: 23, b: 19 },
    chamberFloorWet: { r: 22, g: 28, b: 36 },
    outworldFloor: { r: 54, g: 46, b: 35 },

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
