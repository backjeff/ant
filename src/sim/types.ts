export const Terrain = {
  Floor: 0,
  Wall: 1,
  Nest: 2,
  Dirt: 3,
} as const;

export type TerrainKind = (typeof Terrain)[keyof typeof Terrain];

export type CargoKind = 'none' | 'food' | 'dirt' | 'debris';

export type PheromoneChannel = 'home' | 'food' | 'alarm' | 'dig';

export type AntBehaviorState =
  | 'exploring'
  | 'following_food'
  | 'returning_home'
  | 'digging'
  | 'carrying_dirt'
  | 'cleaning'
  | 'resting'
  | 'alarmed';

export type PresetId =
  | 'subterranean_colony'
  | 'open_meadow'
  | 'double_bridge'
  | 'foraging_rings';

/**
 * Local chemical + tactile reading at a single physical antenna tip.
 */
export interface AntennaReading {
  readonly home: number;
  readonly food: number;
  readonly alarm: number;
  readonly dig: number;
  readonly blocked: boolean;
  readonly isDirt: boolean;
  readonly hasFood: boolean;
  readonly hasDebris: boolean;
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
  readonly hasFood: boolean;
  readonly hasDebris: boolean;
  readonly isNest: boolean;
  /** Tactile openness of immediate 4-connected neighborhood (0..4) */
  readonly openNeighbors: number;
}

/**
 * Local physical contact reading from an immediately adjacent ant (antennal greeting / trophallaxis).
 */
export interface ContactReading {
  readonly touchedAnt: boolean;
  readonly otherCarryingFood: boolean;
  readonly otherCargo: CargoKind;
  readonly otherEnergy: number;
  readonly otherState: AntBehaviorState | null;
}

/**
 * Strictly internal proprioception & individual biological thresholds.
 * Never contains global coordinates or map knowledge.
 */
export interface InternalStateReading {
  readonly energy: number;
  readonly cargo: CargoKind;
  readonly carryingFood: boolean;
  readonly stepsSinceNest: number;
  readonly stepsSinceFood: number;
  readonly stepsSinceDig: number;
  readonly age: number;
  readonly foodThreshold: number;
  readonly digThreshold: number;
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
  readonly pickupDebris: boolean;
  readonly dropCargo: boolean;
  readonly dig: boolean;
  readonly emitChannel: PheromoneChannel | null;
  readonly emitAmount: number;
  readonly shareEnergy: boolean;
  readonly triggerUTurn: boolean;
  readonly stateLabel: AntBehaviorState;
}

/**
 * Pluggable decision interface.
 * Phase 1-3 use BiologicalBrain; Phase 4 can drop in NeuralBrain / NEAT
 * with the exact same sensory contract.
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
  x: number;
  y: number;
  angle: number;
  energy: number;
  cargo: CargoKind;
  carryingFood: boolean;
  stepsSinceNest: number;
  stepsSinceFood: number;
  stepsSinceDig: number;
  age: number;
  readonly foodThreshold: number;
  readonly digThreshold: number;
  readonly wanderNoise: number;
  uTurnTicks: number;
  state: AntBehaviorState;
  lastSensor: SensorInput | null;
  lastAction: AntAction | null;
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
  readonly nestSpawnCost: number;
  readonly seed: number;
}

export interface WorldTelemetry {
  readonly tick: number;
  readonly antCount: number;
  readonly colonyFood: number;
  readonly totalDelivered: number;
  readonly foodRemaining: number;
  readonly cellsDug: number;
  readonly debrisCount: number;
  readonly carryingCount: number;
  readonly exploringCount: number;
  readonly followingCount: number;
  readonly returningCount: number;
  readonly diggingCount: number;
  readonly carryingDirtCount: number;
  readonly alarmedCount: number;
  readonly trophallaxisEvents: number;
}

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  width: 200,
  height: 132,
  initialAnts: 260,
  maxAnts: 600,
  antSpeed: 0.62,
  maxTurnRate: 0.42,
  antennaReach: 3.5,
  antennaAngle: 0.56,
  evaporationRate: 0.0045,
  diffusionRate: 0.14,
  exploreNoise: 0.24,
  nestSpawnCost: 14,
  seed: 42019,
};
