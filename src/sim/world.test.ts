import { describe, expect, it } from 'vitest';
import { AntColonyWorld } from './world.ts';
import type { AntAction, AntBrain, SensorInput } from './types.ts';

describe('AntColonyWorld biological MVP', () => {
  it('enforces strict local sensory isolation in AntBrain inputs', () => {
    let seenInput: SensorInput | null = null;
    const spyBrain: AntBrain = {
      name: 'SpyBrain',
      decide(input: SensorInput): AntAction {
        seenInput = input;
        return {
          turnDelta: 0,
          speedFactor: 0.5,
          pickupFood: false,
          dropFood: false,
          emitChannel: null,
          emitAmount: 0,
          shareEnergy: false,
          triggerUTurn: false,
          stateLabel: 'exploring',
        };
      },
    };

    const world = new AntColonyWorld({ initialAnts: 5, seed: 101 }, spyBrain);
    world.tick();

    expect(seenInput).not.toBeNull();
    const keys = Object.keys(seenInput!).sort();
    expect(keys).toEqual(['antennae', 'contact', 'internal', 'randomA', 'randomB', 'underfoot']);
    // Confirm internal state never leaks global coordinates
    expect('x' in seenInput!.internal).toBe(false);
    expect('y' in seenInput!.internal).toBe(false);
    expect('nestX' in seenInput!.internal).toBe(false);
  });

  it('is 100% deterministic for identical seeds', () => {
    const a = new AntColonyWorld({ initialAnts: 60, seed: 777 });
    const b = new AntColonyWorld({ initialAnts: 60, seed: 777 });

    for (let i = 0; i < 120; i++) {
      a.tick();
      b.tick();
    }

    expect(a.getTelemetry()).toEqual(b.getTelemetry());
    expect(a.ants[0].x).toBe(b.ants[0].x);
    expect(a.ants[0].y).toBe(b.ants[0].y);
    expect(a.ants[0].angle).toBe(b.ants[0].angle);
  });

  it('exhibits emergent foraging and food delivery without global coordinates', () => {
    const world = new AntColonyWorld({ initialAnts: 280, seed: 42019 });
    const initialFood = world.grid.totalFoodRemaining();

    for (let i = 0; i < 1200; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    expect(telemetry.foodRemaining).toBeLessThan(initialFood);
    expect(telemetry.totalDelivered).toBeGreaterThan(15);
    expect(telemetry.followingCount + telemetry.returningCount).toBeGreaterThan(0);
  });

  it('keeps pheromones bounded and evaporates cleanly when no ants emit', () => {
    const idleBrain: AntBrain = {
      name: 'Idle',
      decide: () => ({
        turnDelta: 0,
        speedFactor: 0,
        pickupFood: false,
        dropFood: false,
        emitChannel: null,
        emitAmount: 0,
        shareEnergy: false,
        triggerUTurn: false,
        stateLabel: 'resting',
      }),
    };

    const world = new AntColonyWorld({ initialAnts: 1, seed: 12 }, idleBrain);
    world.grid.depositPheromone('food', 50, 50, 0.9);
    const before = world.grid.samplePheromone('food', 50, 50);
    expect(before).toBeGreaterThan(0.8);

    for (let i = 0; i < 80; i++) {
      world.tick();
    }

    const after = world.grid.samplePheromone('food', 50, 50);
    expect(after).toBeLessThan(before);
    expect(after).toBeGreaterThanOrEqual(0);
  });
});
