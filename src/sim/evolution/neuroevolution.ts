import {
  NeuralBrain,
  crossoverWeights,
  mutateWeights,
  type NeuralGenomeJSON,
} from '../brain/neuralBrain.ts';
import { SeededRng } from '../rng.ts';
import { AntColonyWorld } from '../world.ts';

export interface EvolutionConfig {
  readonly populationSize: number;
  readonly eliteCount: number;
  readonly evalTicks: number;
  readonly evalAnts: number;
  readonly mutationRate: number;
  readonly mutationSigma: number;
  readonly seed: number;
}

export interface GenerationSummary {
  readonly generation: number;
  readonly bestFitness: number;
  readonly avgFitness: number;
  readonly bestDelivered: number;
  readonly bestCellsDug: number;
  readonly bestGenome: NeuralGenomeJSON;
  readonly durationMs: number;
}

export const DEFAULT_EVOLUTION_CONFIG: EvolutionConfig = {
  populationSize: 12,
  eliteCount: 3,
  evalTicks: 340,
  evalAnts: 85,
  mutationRate: 0.15,
  mutationSigma: 0.34,
  seed: 202604,
};

interface EvaluatedIndividual {
  weights: Float32Array;
  fitness: number;
  delivered: number;
  cellsDug: number;
}

/**
 * Colony-level offline Neuroevolution engine (Genetic Algorithm with elitism,
 * tournament selection, blend/uniform crossover, and adaptive Gaussian mutation).
 *
 * Evaluates each genome by running an entire headless colony in a compact
 * deterministic arena — selecting for collective foraging, food delivery,
 * excavation, and brood survival without ever leaking global state to agents.
 */
export class NeuroEvolutionEngine {
  readonly config: EvolutionConfig;
  private readonly rng: SeededRng;

  generation = 0;
  private population: Float32Array[] = [];
  bestEver: {
    weights: Float32Array;
    fitness: number;
    delivered: number;
    cellsDug: number;
    generation: number;
  } | null = null;

  readonly history: Array<{
    generation: number;
    bestFitness: number;
    avgFitness: number;
    bestDelivered: number;
  }> = [];

  constructor(config: Partial<EvolutionConfig> = {}) {
    this.config = { ...DEFAULT_EVOLUTION_CONFIG, ...config };
    this.rng = new SeededRng(this.config.seed);
    this.initPopulation();
  }

  private initPopulation(): void {
    this.population = [];
    for (let i = 0; i < this.config.populationSize; i++) {
      this.population.push(NeuralBrain.createRandom(this.rng, 0.8).weights);
    }
  }

  /**
   * Evaluates one full generation of colonies headlessly and breeds the next generation.
   */
  stepGeneration(): GenerationSummary {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.generation++;

    // Use a shared seed per generation so every colony faces the exact same fair arena
    const genEvalSeed = (this.config.seed + this.generation * 7919) >>> 0;
    const evaluated: EvaluatedIndividual[] = [];

    for (let i = 0; i < this.population.length; i++) {
      const weights = this.population[i];
      const result = this.evaluateColony(weights, genEvalSeed);
      evaluated.push({
        weights,
        fitness: result.fitness,
        delivered: result.delivered,
        cellsDug: result.cellsDug,
      });
    }

    evaluated.sort((a, b) => b.fitness - a.fitness);

    let fitnessSum = 0;
    for (let i = 0; i < evaluated.length; i++) {
      fitnessSum += evaluated[i].fitness;
    }
    const avgFitness = fitnessSum / Math.max(1, evaluated.length);
    const best = evaluated[0];

    if (!this.bestEver || best.fitness >= this.bestEver.fitness) {
      this.bestEver = {
        weights: new Float32Array(best.weights),
        fitness: best.fitness,
        delivered: best.delivered,
        cellsDug: best.cellsDug,
        generation: this.generation,
      };
    }

    this.history.push({
      generation: this.generation,
      bestFitness: best.fitness,
      avgFitness,
      bestDelivered: best.delivered,
    });

    // Breed next generation: elitism + tournament crossover + mutation
    const nextPop: Float32Array[] = [];
    const elites = Math.min(this.config.eliteCount, evaluated.length);
    for (let i = 0; i < elites; i++) {
      nextPop.push(new Float32Array(evaluated[i].weights));
    }

    // Keep champion across generations to prevent catastrophic forgetting
    if (this.bestEver && nextPop.length < this.config.populationSize) {
      nextPop.push(
        mutateWeights(
          this.bestEver.weights,
          this.rng,
          this.config.mutationRate * 0.65,
          this.config.mutationSigma * 0.6,
        ),
      );
    }

    while (nextPop.length < this.config.populationSize) {
      const parentA = this.tournamentPick(evaluated);
      const parentB = this.tournamentPick(evaluated);
      const child = crossoverWeights(parentA.weights, parentB.weights, this.rng);
      const mutated = mutateWeights(
        child,
        this.rng,
        this.config.mutationRate,
        this.config.mutationSigma,
      );
      nextPop.push(mutated);
    }

    this.population = nextPop;

    const champion = this.bestEver ?? {
      weights: best.weights,
      fitness: best.fitness,
      delivered: best.delivered,
      cellsDug: best.cellsDug,
      generation: this.generation,
    };

    const bestBrain = new NeuralBrain(champion.weights, {
      generation: champion.generation,
      fitness: champion.fitness,
      delivered: champion.delivered,
    });

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      generation: this.generation,
      bestFitness: best.fitness,
      avgFitness,
      bestDelivered: best.delivered,
      bestCellsDug: best.cellsDug,
      bestGenome: bestBrain.toJSON(),
      durationMs: Math.round(t1 - t0),
    };
  }

  /**
   * Runs one fast headless colony simulation and returns collective biological fitness.
   */
  private evaluateColony(
    weights: Float32Array,
    evalSeed: number,
  ): { fitness: number; delivered: number; cellsDug: number } {
    const brain = new NeuralBrain(weights, { generation: this.generation });
    const world = new AntColonyWorld(
      {
        width: 112,
        height: 76,
        initialAnts: this.config.evalAnts,
        maxAnts: this.config.evalAnts + 40,
        seed: evalSeed,
      },
      brain,
      'open_meadow',
    );

    const initialFood = world.grid.totalFoodRemaining();
    let maxCarryingObserved = 0;
    let avgDispersionSum = 0;

    for (let t = 0; t < this.config.evalTicks; t++) {
      world.tick();
      if (t % 20 === 0) {
        let carrying = 0;
        let outsideNest = 0;
        for (let i = 0; i < world.ants.length; i++) {
          const a = world.ants[i];
          if (a.cargo === 'food') carrying++;
          if (a.stepsSinceNest > 15) outsideNest++;
        }
        if (carrying > maxCarryingObserved) maxCarryingObserved = carrying;
        avgDispersionSum += outsideNest / Math.max(1, world.ants.length);
      }
    }

    const telemetry = world.getTelemetry();
    const foodConsumed = Math.max(0, initialFood - telemetry.foodRemaining);
    const sampleCount = Math.ceil(this.config.evalTicks / 20);
    const dispersionScore = (avgDispersionSum / Math.max(1, sampleCount)) * 12;

    // Collective colony fitness:
    // Strongest reward for food delivered to nest, shaped by food discovery & healthy exploration.
    const fitness =
      telemetry.totalDelivered * 120 +
      foodConsumed * 16 +
      maxCarryingObserved * 6 +
      telemetry.cellsDug * 1.5 +
      telemetry.hatchedCount * 20 +
      dispersionScore;

    return {
      fitness,
      delivered: telemetry.totalDelivered,
      cellsDug: telemetry.cellsDug,
    };
  }

  private tournamentPick(evaluated: EvaluatedIndividual[]): EvaluatedIndividual {
    const k = Math.min(3, evaluated.length);
    let best = evaluated[Math.floor(this.rng.next() * evaluated.length)];
    for (let i = 1; i < k; i++) {
      const candidate = evaluated[Math.floor(this.rng.next() * evaluated.length)];
      if (candidate.fitness > best.fitness) {
        best = candidate;
      }
    }
    return best;
  }
}
