import { describe, expect, it } from 'vitest';
import { NeuralBrain, NEURAL_WEIGHT_COUNT } from '../brain/neuralBrain.ts';
import { SeededRng } from '../rng.ts';
import { AntColonyWorld } from '../world.ts';
import { NeuroEvolutionEngine } from './neuroevolution.ts';

describe('NeuralBrain & colony-level NeuroEvolutionEngine (v0.4)', () => {
  it('round-trips NeuralBrain genome JSON and produces identical decisions', () => {
    const rng = new SeededRng(12345);
    const original = NeuralBrain.createRandom(rng);
    const json = original.toJSON();

    expect(json.version).toBe(1);
    expect(json.weights.length).toBe(NEURAL_WEIGHT_COUNT);

    const restored = NeuralBrain.fromJSON(json);
    const worldA = new AntColonyWorld({ initialAnts: 20, seed: 55 }, NeuralBrain.fromJSON(json), 'open_meadow');
    const worldB = new AntColonyWorld({ initialAnts: 20, seed: 55 }, restored, 'open_meadow');

    for (let i = 0; i < 40; i++) {
      worldA.tick();
      worldB.tick();
    }

    expect(worldA.ants[0].x).toBe(worldB.ants[0].x);
    expect(worldA.ants[0].y).toBe(worldB.ants[0].y);
    expect(restored.lastActivations).not.toBeNull();
  });

  it('plugs NeuralBrain into AntColonyWorld without errors across presets', () => {
    const brain = NeuralBrain.createRandom(new SeededRng(99));
    const world = new AntColonyWorld({ initialAnts: 50, seed: 88 }, brain, 'subterranean_colony');

    for (let i = 0; i < 100; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    expect(telemetry.tick).toBe(100);
    expect(telemetry.antCount).toBeGreaterThan(0);
    expect(Number.isFinite(world.ants[0].x)).toBe(true);
    expect(Number.isFinite(world.ants[0].y)).toBe(true);
  });

  it('evolves colonies headlessly and tracks improving champion fitness', () => {
    const evo = new NeuroEvolutionEngine({
      populationSize: 6,
      eliteCount: 2,
      evalTicks: 160,
      evalAnts: 50,
      seed: 31415,
    });

    const gen1 = evo.stepGeneration();
    const gen2 = evo.stepGeneration();
    const gen3 = evo.stepGeneration();

    expect(gen1.generation).toBe(1);
    expect(gen3.generation).toBe(3);
    expect(gen3.bestGenome.weights.length).toBe(NEURAL_WEIGHT_COUNT);
    expect(evo.history.length).toBe(3);
    expect(gen3.bestFitness).toBeGreaterThan(0);
    expect(evo.bestEver!.fitness).toBeGreaterThanOrEqual(gen1.bestFitness);
    expect(evo.bestEver!.fitness).toBeGreaterThanOrEqual(gen2.bestFitness);
  });
});
