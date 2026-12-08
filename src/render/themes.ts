export type VisualStyleId = 'cartoon' | 'telemetry_dark';

export interface VisualStyleMeta {
  readonly id: VisualStyleId;
  readonly label: string;
  readonly description: string;
}

export const VISUAL_STYLES: readonly VisualStyleMeta[] = [
  {
    id: 'cartoon',
    label: 'Cartoon (Alto Contraste)',
    description: 'Fundo escuro neutro, formigas claras expressivas e trilhas neon de alto contraste.',
  },
  {
    id: 'telemetry_dark',
    label: 'Telemetria Escura',
    description: 'Visual científico minimalista de alto contraste para análise de gradientes.',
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

  // Interior covered chamber floor vs bright Outworld floor
  readonly chamberFloorDry: RgbTuple;
  readonly chamberFloorWet: RgbTuple;
  readonly outworldFloor: RgbTuple;

  // Classic excavatable dirt & nest colors
  readonly dirtBase: RgbTuple;
  readonly nestWarm: RgbTuple;

  // High-contrast pheromone trail colors (data-driven per theme)
  readonly pheromoneHome: RgbTuple;
  readonly pheromoneFood: RgbTuple;
  readonly pheromoneDig: RgbTuple;
  readonly pheromoneBrood: RgbTuple;
  readonly pheromoneAlarm: RgbTuple;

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
    label: 'Cartoon (Alto Contraste)',
    isLightSubstrate: false,
    isCartoon: true,
    canvasBg: '#111622',

    // Neutral cool slate-indigo walls with crisp dark ink outline (zero color clash with trails!)
    wallBase: { r: 72, g: 86, b: 116 },
    wallBorder: { r: 16, g: 21, b: 34 },

    // Dark neutral chamber floor (dry charcoal -> cool wet navy) vs lighter slate Outworld
    chamberFloorDry: { r: 19, g: 23, b: 33 },
    chamberFloorWet: { r: 16, g: 46, b: 74 },
    outworldFloor: { r: 44, g: 53, b: 71 },

    dirtBase: { r: 78, g: 72, b: 92 },
    nestWarm: { r: 46, g: 54, b: 74 },

    // Vivid, color-wheel-separated neon trails for instant readability on mobile
    pheromoneHome: { r: 0, g: 229, b: 255 },    // Electric Cyan (#00e5ff)
    pheromoneFood: { r: 255, g: 46, b: 196 },   // Hot Neon Magenta (#ff2ec4)
    pheromoneDig: { r: 57, g: 255, b: 20 },     // Neon Lime (#39ff14)
    pheromoneBrood: { r: 192, g: 132, b: 252 }, // Bright Violet (#c084fc)
    pheromoneAlarm: { r: 255, g: 42, b: 42 },   // Blazing Red (#ff2a2a)

    // Bright cartoon ants with crisp black ink outline (pop clearly over dark slate & neon trails)
    antOutline: '#090d16',
    workerThorax: '#f1f5f9',
    workerGaster: '#cbd5e1',
    workerHead: '#ffffff',
    workerLegs: '#94a3b8',
    workerRestingThorax: '#6b7a90',
    workerRestingGaster: '#4e5b6e',

    majorThorax: '#ffe4c4',
    majorGaster: '#94a3b8',
    majorHead: '#ff4757',

    queenGaster: '#9333ea',
    queenThorax: '#facc15',
    queenHead: '#ff6b35',
    chitinSpecular: 'rgba(255, 255, 255, 0.72)',

    pheromoneAlpha: 1.0,
    drawPhysicalFixtures: true,
  },

  telemetry_dark: {
    id: 'telemetry_dark',
    label: 'Telemetria Escura',
    isLightSubstrate: false,
    isCartoon: false,
    canvasBg: '#0c0f16',

    wallBase: { r: 56, g: 62, b: 74 },
    wallBorder: { r: 94, g: 102, b: 118 },

    chamberFloorDry: { r: 14, g: 17, b: 23 },
    chamberFloorWet: { r: 16, g: 34, b: 54 },
    outworldFloor: { r: 30, g: 35, b: 46 },

    dirtBase: { r: 68, g: 60, b: 72 },
    nestWarm: { r: 42, g: 46, b: 58 },

    pheromoneHome: { r: 0, g: 229, b: 255 },
    pheromoneFood: { r: 255, g: 46, b: 196 },
    pheromoneDig: { r: 57, g: 255, b: 20 },
    pheromoneBrood: { r: 192, g: 132, b: 252 },
    pheromoneAlarm: { r: 255, g: 42, b: 42 },

    antOutline: 'rgba(10, 12, 18, 0.85)',
    workerThorax: '#e2e8f0',
    workerGaster: '#94a3b8',
    workerHead: '#f8fafc',
    workerLegs: 'rgba(203, 213, 225, 0.78)',
    workerRestingThorax: '#64748b',
    workerRestingGaster: '#475569',

    majorThorax: '#fdba74',
    majorGaster: '#94a3b8',
    majorHead: '#f43f5e',

    queenGaster: '#7e22ce',
    queenThorax: '#facc15',
    queenHead: '#fb923c',
    chitinSpecular: 'rgba(255, 255, 255, 0.4)',

    pheromoneAlpha: 1.0,
    drawPhysicalFixtures: true,
  },
};
