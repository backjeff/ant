import { SeededRng } from '../rng.ts';
import type {
  AntAction,
  AntBehaviorState,
  AntBrain,
  PheromoneChannel,
  SensorInput,
} from '../types.ts';

export const NEURAL_INPUT_SIZE = 24;
export const NEURAL_HIDDEN_SIZE = 14;
export const NEURAL_OUTPUT_SIZE = 8;

export const NEURAL_WEIGHT_COUNT =
  NEURAL_INPUT_SIZE * NEURAL_HIDDEN_SIZE +
  NEURAL_HIDDEN_SIZE +
  NEURAL_HIDDEN_SIZE * NEURAL_OUTPUT_SIZE +
  NEURAL_OUTPUT_SIZE;

export interface NeuralGenomeJSON {
  readonly version: 1;
  readonly architecture: {
    readonly inputs: number;
    readonly hidden: number;
    readonly outputs: number;
  };
  readonly generation: number;
  readonly fitness: number;
  readonly delivered: number;
  readonly weights: number[];
}

export interface NeuralActivationSnapshot {
  readonly turn: number;
  readonly speed: number;
  readonly emitHome: number;
  readonly emitFood: number;
  readonly emitDig: number;
  readonly emitAlarm: number;
  readonly actionGate: number;
  readonly uTurnGate: number;
}

/**
 * Compact feed-forward Neural Network brain (24 -> 14 -> 8, tanh activations)
 * implementing the exact same strictly local `AntBrain` interface as `BiologicalBrain`.
 *
 * Zero global coordinates or world references — reads only `SensorInput`.
 */
export class NeuralBrain implements AntBrain {
  readonly name: string;
  readonly weights: Float32Array;
  readonly generation: number;
  readonly fitness: number;
  readonly delivered: number;

  private readonly inputBuf = new Float32Array(NEURAL_INPUT_SIZE);
  private readonly hiddenBuf = new Float32Array(NEURAL_HIDDEN_SIZE);
  private readonly outputBuf = new Float32Array(NEURAL_OUTPUT_SIZE);
  lastActivations: NeuralActivationSnapshot | null = null;

  constructor(
    weights: Float32Array | number[],
    meta: { generation?: number; fitness?: number; delivered?: number } = {},
  ) {
    if (weights.length !== NEURAL_WEIGHT_COUNT) {
      throw new Error(
        `Invalid NeuralBrain weight count: expected ${NEURAL_WEIGHT_COUNT}, got ${weights.length}`,
      );
    }
    this.weights = weights instanceof Float32Array ? new Float32Array(weights) : Float32Array.from(weights);
    this.generation = meta.generation ?? 0;
    this.fitness = meta.fitness ?? 0;
    this.delivered = meta.delivered ?? 0;
    this.name = `Neural (Gen #${this.generation})`;
  }

  static createRandom(rng: SeededRng, scale = 0.75): NeuralBrain {
    const w = new Float32Array(NEURAL_WEIGHT_COUNT);
    for (let i = 0; i < w.length; i++) {
      // Approximate Gaussian via sum of 2 uniforms
      const g = (rng.next() + rng.next() - 1) * scale;
      w[i] = g;
    }
    return new NeuralBrain(w, { generation: 0, fitness: 0, delivered: 0 });
  }

  static fromJSON(json: NeuralGenomeJSON): NeuralBrain {
    if (
      !json ||
      json.version !== 1 ||
      !Array.isArray(json.weights) ||
      json.weights.length !== NEURAL_WEIGHT_COUNT
    ) {
      throw new Error('Genoma JSON inválido ou incompatível com a arquitetura 24-14-8.');
    }
    return new NeuralBrain(json.weights, {
      generation: json.generation ?? 0,
      fitness: json.fitness ?? 0,
      delivered: json.delivered ?? 0,
    });
  }

  toJSON(): NeuralGenomeJSON {
    const rounded = new Array<number>(this.weights.length);
    for (let i = 0; i < this.weights.length; i++) {
      rounded[i] = Math.round(this.weights[i] * 10000) / 10000;
    }
    return {
      version: 1,
      architecture: {
        inputs: NEURAL_INPUT_SIZE,
        hidden: NEURAL_HIDDEN_SIZE,
        outputs: NEURAL_OUTPUT_SIZE,
      },
      generation: this.generation,
      fitness: Math.round(this.fitness * 100) / 100,
      delivered: this.delivered,
      weights: rounded,
    };
  }

  decide(input: SensorInput): AntAction {
    const { antennae, underfoot, contact, internal, randomA } = input;
    const { left, center, right } = antennae;

    // 1. Encode strictly local sensory readings into normalized input vector [-1, 1] / [0, 1]
    const x = this.inputBuf;
    x[0] = left.home;
    x[1] = center.home;
    x[2] = right.home;
    x[3] = left.food;
    x[4] = center.food;
    x[5] = right.food;
    x[6] = left.dig;
    x[7] = right.dig;
    x[8] = left.alarm;
    x[9] = right.alarm;
    x[10] = left.brood;
    x[11] = right.brood;

    x[12] = left.blocked ? 1 : 0;
    x[13] = center.blocked ? 1 : 0;
    x[14] = right.blocked ? 1 : 0;
    x[15] = center.isDirt ? 1 : 0;
    x[16] = (right.hasFood ? 1 : 0) - (left.hasFood ? 1 : 0);
    x[17] = center.hasFood || underfoot.hasFood ? 1 : 0;
    x[18] = (right.isNest ? 1 : 0) - (left.isNest ? 1 : 0);
    x[19] = underfoot.isNest ? 1 : 0;

    x[20] = internal.cargo === 'food' ? 1 : 0;
    x[21] = internal.cargo === 'dirt' || internal.cargo === 'debris' ? 1 : 0;
    x[22] = internal.caste === 'soldier' ? 1 : 0;
    x[23] =
      contact.touchedIntruder || left.hasIntruder || center.hasIntruder || right.hasIntruder
        ? 1
        : 0;

    // 2. Forward pass: input (24) -> hidden (14, tanh) -> output (8, tanh)
    const w = this.weights;
    const h = this.hiddenBuf;
    const out = this.outputBuf;

    let offset = 0;
    for (let j = 0; j < NEURAL_HIDDEN_SIZE; j++) {
      let sum = 0;
      for (let i = 0; i < NEURAL_INPUT_SIZE; i++) {
        sum += x[i] * w[offset++];
      }
      sum += w[offset++]; // bias
      h[j] = Math.tanh(sum);
    }

    for (let k = 0; k < NEURAL_OUTPUT_SIZE; k++) {
      let sum = 0;
      for (let j = 0; j < NEURAL_HIDDEN_SIZE; j++) {
        sum += h[j] * w[offset++];
      }
      sum += w[offset++]; // bias
      out[k] = Math.tanh(sum);
    }

    const turnOut = out[0];
    const speedOut = out[1];
    const emitHomeOut = out[2];
    const emitFoodOut = out[3];
    const emitDigOut = out[4];
    const emitAlarmOut = out[5];
    const actionGate = out[6];
    const uTurnGate = out[7];

    this.lastActivations = {
      turn: turnOut,
      speed: speedOut,
      emitHome: emitHomeOut,
      emitFood: emitFoodOut,
      emitDig: emitDigOut,
      emitAlarm: emitAlarmOut,
      actionGate,
      uTurnGate,
    };

    // Reflexive U-turn continuation if previously triggered by the network
    if (internal.uTurnTicks > 0) {
      return {
        turnDelta: 1.05,
        speedFactor: 0.35,
        pickupFood: false,
        pickupStoredSeed: false,
        storeSeed: false,
        eatFood: false,
        pickupDebris: false,
        pickupBrood: false,
        dropCargo: false,
        drinkWater: false,
        dig: false,
        feedBrood: false,
        feedQueen: false,
        attack: false,
        emitChannel: internal.cargo === 'food' ? 'food' : 'home',
        emitAmount: internal.cargo === 'food' ? 0.75 : 0.25,
        shareEnergy: false,
        exciteNeighbors: internal.cargo === 'food',
        triggerUTurn: false,
        stateLabel: internal.cargo === 'food' ? 'returning_home' : 'exploring',
      };
    }

    // 3. Map continuous network outputs to physical effectors
    const noise = (randomA - 0.5) * internal.wanderNoise * 0.65;
    const turnDelta = turnOut * 0.48 + noise;
    const speedFactor = 0.28 + (speedOut + 1) * 0.5;

    let pickupFood = false;
    let storeSeed = false;
    let pickupDebris = false;
    let dropCargo = false;
    let drinkWater = false;
    let dig = false;
    let feedBrood = false;
    let attack = false;
    let triggerUTurn = false;

    if (underfoot.hasFood && internal.cargo === 'none' && actionGate > -0.25) {
      pickupFood = true;
      triggerUTurn = uTurnGate > -0.15;
    } else if (underfoot.isNest && internal.cargo === 'food' && actionGate > -0.25) {
      dropCargo = true;
      triggerUTurn = uTurnGate > -0.15;
    } else if (
      internal.cargo === 'food' &&
      underfoot.light < 0.35 &&
      underfoot.humidity < 0.45 &&
      actionGate > 0.15
    ) {
      storeSeed = true;
      triggerUTurn = uTurnGate > -0.15;
    } else if (
      (internal.cargo === 'dirt' || internal.cargo === 'debris') &&
      !underfoot.isNest &&
      underfoot.openNeighbors >= 3 &&
      actionGate < -0.1
    ) {
      dropCargo = true;
      triggerUTurn = uTurnGate > 0;
    } else if (internal.cargo === 'none' && center.isDirt && emitDigOut > 0.35) {
      dig = true;
      triggerUTurn = uTurnGate > 0;
    } else if (underfoot.hasHungryBrood && actionGate > 0.15) {
      feedBrood = true;
    } else if (underfoot.hasWater && internal.hydration < 0.6) {
      drinkWater = true;
    } else if (
      internal.cargo === 'none' &&
      underfoot.hasDebris &&
      underfoot.isNest &&
      actionGate < -0.35
    ) {
      pickupDebris = true;
    }

    if (x[23] > 0.5 && emitAlarmOut > -0.1) {
      attack = true;
    }

    // Pick strongest chemical gland secretion above threshold
    let emitChannel: PheromoneChannel | null = null;
    let emitAmount = 0;

    let bestScore = 0.12;
    if (emitHomeOut > bestScore && internal.stepsSinceNest < 420) {
      bestScore = emitHomeOut;
      emitChannel = 'home';
      emitAmount = Math.max(0.03, emitHomeOut * 0.65 * Math.exp(-internal.stepsSinceNest / 210));
    }
    if (emitFoodOut > bestScore && internal.stepsSinceFood < 400) {
      bestScore = emitFoodOut;
      emitChannel = 'food';
      emitAmount = Math.max(0.05, emitFoodOut * 0.85 * Math.exp(-internal.stepsSinceFood / 210));
    }
    if (emitDigOut > Math.max(bestScore, 0.35)) {
      bestScore = emitDigOut;
      emitChannel = 'dig';
      emitAmount = emitDigOut * 0.75;
    }
    if (emitAlarmOut > Math.max(bestScore, 0.48)) {
      emitChannel = 'alarm';
      emitAmount = emitAlarmOut * 0.9;
    }

    let stateLabel: AntBehaviorState = 'exploring';
    if (attack || (emitChannel === 'alarm' && internal.caste === 'soldier')) {
      stateLabel = 'defending';
    } else if (emitChannel === 'alarm') {
      stateLabel = 'alarmed';
    } else if (storeSeed) {
      stateLabel = 'storing_seed';
    } else if (internal.cargo === 'food') {
      stateLabel = 'returning_home';
    } else if (dig) {
      stateLabel = 'digging';
    } else if (internal.cargo === 'dirt') {
      stateLabel = 'carrying_dirt';
    } else if (feedBrood) {
      stateLabel = 'nursing';
    } else if (drinkWater) {
      stateLabel = 'drinking';
    } else if (Math.max(left.food, center.food, right.food) > 0.02) {
      stateLabel = 'following_food';
    }

    const eatFood =
      internal.energy < 0.6 &&
      (underfoot.hasStoredSeed || underfoot.isNest || (internal.energy < 0.35 && underfoot.hasFood));
    const feedQueen =
      underfoot.hasHungryQueen &&
      (internal.cargo === 'food' || internal.energy > 0.45 || internal.hydration > 0.55);

    return {
      turnDelta,
      speedFactor,
      pickupFood,
      pickupStoredSeed: false,
      storeSeed,
      eatFood,
      pickupDebris,
      pickupBrood: false,
      dropCargo,
      drinkWater,
      dig,
      feedBrood,
      feedQueen,
      attack,
      emitChannel,
      emitAmount,
      shareEnergy: contact.touchedAnt && internal.energy > 0.58 && contact.otherEnergy < internal.energy - 0.14,
      exciteNeighbors: internal.cargo === 'food',
      triggerUTurn,
      stateLabel: eatFood ? 'eating' : feedQueen ? 'nursing' : stateLabel,
    };
  }
}

export function crossoverWeights(
  a: Float32Array,
  b: Float32Array,
  rng: SeededRng,
): Float32Array {
  const child = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    const r = rng.next();
    if (r < 0.45) {
      child[i] = a[i];
    } else if (r < 0.9) {
      child[i] = b[i];
    } else {
      // Arithmetic blend for smooth weight interpolation
      child[i] = (a[i] + b[i]) * 0.5;
    }
  }
  return child;
}

export function mutateWeights(
  weights: Float32Array,
  rng: SeededRng,
  mutationRate = 0.14,
  mutationSigma = 0.32,
): Float32Array {
  const out = new Float32Array(weights);
  for (let i = 0; i < out.length; i++) {
    if (rng.next() < mutationRate) {
      const delta = (rng.next() + rng.next() + rng.next() - 1.5) * mutationSigma;
      out[i] = Math.max(-3.5, Math.min(3.5, out[i] + delta));
    }
  }
  return out;
}
