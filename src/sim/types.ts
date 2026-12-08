export const Terrain = {
  Floor: 0,
  Wall: 1,
  Nest: 2,
  Dirt: 3,
} as const;

export type TerrainKind = (typeof Terrain)[keyof typeof Terrain];

export type CargoKind = 'none' | 'food' | 'dirt' | 'debris' | 'egg' | 'larva' | 'pupa';

export type AntCaste = 'worker' | 'soldier';

export type BroodStage = 'egg' | 'larva' | 'pupa';

export type PheromoneChannel = 'home' | 'food' | 'alarm' | 'dig' | 'brood';

export type AntBehaviorState =
  | 'exploring'
  | 'following_food'
  | 'returning_home'
  | 'storing_seed'
  | 'eating'
  | 'moving_brood'
  | 'drinking'
  | 'digging'
  | 'carrying_dirt'
  | 'cleaning'
  | 'nursing'
  | 'defending'
  | 'resting'
  | 'alarmed';

export type PresetId =
  | 'messor_formicarium'
  | 'subterranean_colony'
  | 'open_meadow'
  | 'double_bridge'
  | 'foraging_rings';

/**
 * Local chemical + physical microclimate + tactile reading at a single physical antenna tip.
 */
export interface AntennaReading {
  readonly home: number;
  readonly food: number;
  readonly alarm: number;
  readonly dig: number;
  readonly brood: number;
  /** Local relative humidity [0..1] (0=dry, 1=saturated) */
  readonly humidity: number;
  /** Local normalized temperature [0..1] mapped to 20°C..32°C */
  readonly temperature: number;
  /** Local light intensity [0..1] (0=dark covered chamber, 1=bright outworld) */
  readonly light: number;
  readonly blocked: boolean;
  readonly isDirt: boolean;
  readonly hasFood: boolean;
  readonly hasStoredSeed: boolean;
  readonly hasWater: boolean;
  readonly hasDebris: boolean;
  readonly hasBrood: boolean;
  readonly hasIntruder: boolean;
  readonly isNest: boolean;
}

/**
 * Local perception directly beneath the ant's body.
 */
export interface UnderfootReading {
  readonly home: number;
  readonly food: number;
  readonly alarm: number;
  readonly dig: number;
  readonly brood: number;
  readonly humidity: number;
  readonly temperature: number;
  readonly light: number;
  readonly hasFood: boolean;
  readonly hasStoredSeed: boolean;
  readonly hasWater: boolean;
  readonly hasDebris: boolean;
  readonly hasHungryBrood: boolean;
  readonly hasMisplacedBrood: boolean;
  /** True only when physically beside a living hungry or thirsty Queen (strictly local contact) */
  readonly hasHungryQueen: boolean;
  readonly isNest: boolean;
  /** Tactile openness of immediate 4-connected neighborhood (0..4) */
  readonly openNeighbors: number;
  /** Local tactile clearance at ~4-cell antenna span (0..8): low in corridors, high inside chambers */
  readonly chamberSpace: number;
}

/**
 * Local physical contact reading from an immediately adjacent entity.
 */
export interface ContactReading {
  readonly touchedAnt: boolean;
  readonly touchedIntruder: boolean;
  readonly otherCarryingFood: boolean;
  readonly otherCargo: CargoKind;
  readonly otherEnergy: number;
  readonly otherHydration: number;
  readonly otherExcitement: number;
  readonly otherState: AntBehaviorState | null;
}

/**
 * Strictly internal proprioception & individual biological thresholds.
 * Never contains global coordinates or map knowledge.
 */
export interface InternalStateReading {
  readonly caste: AntCaste;
  /** ~14% of workers are natural scouts that patrol outside even without active food trails */
  readonly isScout: boolean;
  readonly hp: number;
  readonly energy: number;
  readonly hydration: number;
  /** Encounter-driven recruitment arousal [0..1] (Deborah Gordon's antennal-rate model) */
  readonly forageExcitement: number;
  /** Individual threshold to wake up from inactive nest reserve and forage outside */
  readonly recruitThreshold: number;
  readonly cargo: CargoKind;
  readonly carryingFood: boolean;
  readonly stepsSinceNest: number;
  readonly stepsSinceFood: number;
  readonly stepsSinceDig: number;
  readonly age: number;
  readonly foodThreshold: number;
  readonly digThreshold: number;
  readonly broodThreshold: number;
  readonly wanderNoise: number;
  readonly uTurnTicks: number;
}

/**
 * The ONLY input an AntBrain is allowed to receive on each tick.
 * Enforces strict sensory isolation — zero access to World state or global positions.
 */
export interface SensorInput {
  readonly antennae: {
    readonly left: AntennaReading;
    readonly center: AntennaReading;
    readonly right: AntennaReading;
  };
  readonly underfoot: UnderfootReading;
  readonly contact: ContactReading;
  readonly internal: InternalStateReading;
  /** Uniform random value in [0, 1) supplied by the world's deterministic RNG */
  readonly randomA: number;
  /** Second uniform random value in [0, 1) for independent decisions */
  readonly randomB: number;
}

/**
 * Physical motor & chemical effector outputs produced by an AntBrain.
 */
export interface AntAction {
  readonly turnDelta: number;
  readonly speedFactor: number;
  readonly pickupFood: boolean;
  readonly pickupStoredSeed: boolean;
  readonly storeSeed: boolean;
  readonly eatFood: boolean;
  readonly pickupDebris: boolean;
  readonly pickupBrood: boolean;
  readonly dropCargo: boolean;
  readonly drinkWater: boolean;
  readonly dig: boolean;
  readonly feedBrood: boolean;
  readonly feedQueen: boolean;
  readonly attack: boolean;
  readonly emitChannel: PheromoneChannel | null;
  readonly emitAmount: number;
  readonly shareEnergy: boolean;
  /** Motor display / antennal recruitment signal to wake nearby resting workers */
  readonly exciteNeighbors: boolean;
  readonly triggerUTurn: boolean;
  readonly stateLabel: AntBehaviorState;
}

/**
 * Pluggable decision interface.
 * BiologicalBrain (Messor barbarus) and NeuralBrain both share this exact contract.
 */
export interface AntBrain {
  readonly name: string;
  decide(input: SensorInput): AntAction;
}

/**
 * Internal simulation entity representing an individual ant in the world.
 */
export interface AntAgent {
  readonly id: number;
  readonly caste: AntCaste;
  readonly isScout: boolean;
  x: number;
  y: number;
  angle: number;
  hp: number;
  readonly maxHp: number;
  energy: number;
  hydration: number;
  forageExcitement: number;
  readonly recruitThreshold: number;
  cargo: CargoKind;
  carryingFood: boolean;
  carriedBrood: BroodEntity | null;
  stepsSinceNest: number;
  stepsSinceFood: number;
  stepsSinceDig: number;
  age: number;
  readonly maxAge: number;
  readonly foodThreshold: number;
  readonly digThreshold: number;
  readonly broodThreshold: number;
  readonly wanderNoise: number;
  uTurnTicks: number;
  state: AntBehaviorState;
  lastSensor: SensorInput | null;
  lastAction: AntAction | null;
}

export interface QueenEntity {
  x: number;
  y: number;
  angle: number;
  energy: number;
  hydration: number;
  alive: boolean;
  layCooldown: number;
  eggsLaid: number;
  isRelocating: boolean;
}

export interface BroodEntity {
  readonly id: number;
  x: number;
  y: number;
  stage: BroodStage;
  age: number;
  fedProgress: number;
  hunger: number;
  starveTicks: number;
}

export interface IntruderEntity {
  readonly id: number;
  x: number;
  y: number;
  angle: number;
  hp: number;
  readonly maxHp: number;
  attackCooldown: number;
}

export interface WorldConfig {
  readonly width: number;
  readonly height: number;
  readonly initialAnts: number;
  readonly maxAnts: number;
  readonly antSpeed: number;
  readonly maxTurnRate: number;
  readonly antennaReach: number;
  readonly antennaAngle: number;
  readonly evaporationRate: number;
  readonly diffusionRate: number;
  readonly exploreNoise: number;
  readonly eggFoodCost: number;
  readonly seed: number;
}

export interface WorldTelemetry {
  readonly tick: number;
  readonly antCount: number;
  readonly workerCount: number;
  readonly soldierCount: number;
  readonly broodCount: number;
  readonly eggCount: number;
  readonly larvaCount: number;
  readonly pupaCount: number;
  readonly hatchedCount: number;
  readonly broodMoved: number;
  readonly intruderCount: number;
  readonly intrudersDefeated: number;
  readonly colonyFood: number;
  readonly storedSeeds: number;
  readonly seedsMilled: number;
  readonly totalDelivered: number;
  readonly foodRemaining: number;
  readonly cellsDug: number;
  readonly debrisCount: number;
  readonly trashExported: number;
  readonly queenHumidity: number;
  readonly queenTempC: number;
  readonly queenLight: number;
  readonly queenEnergy: number;
  readonly queenAlive: boolean;
  readonly queenRelocating: boolean;
  readonly starvedCount: number;
  readonly dehydratedCount: number;
  readonly broodStarvedCount: number;
  readonly totalDeaths: number;
  readonly restingCount: number;
  readonly scoutsOutCount: number;
  readonly carryingCount: number;
  readonly exploringCount: number;
  readonly followingCount: number;
  readonly returningCount: number;
  readonly diggingCount: number;
  readonly carryingDirtCount: number;
  readonly nursingCount: number;
  readonly defendingCount: number;
  readonly alarmedCount: number;
  readonly trophallaxisEvents: number;
}

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  width: 200,
  height: 132,
  initialAnts: 220,
  maxAnts: 540,
  antSpeed: 0.62,
  maxTurnRate: 0.42,
  antennaReach: 3.5,
  antennaAngle: 0.56,
  evaporationRate: 0.0045,
  diffusionRate: 0.14,
  exploreNoise: 0.24,
  eggFoodCost: 4,
  seed: 42019,
};
