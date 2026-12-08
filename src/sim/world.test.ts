import { describe, expect, it } from 'vitest';
import { AntColonyWorld } from './world.ts';
import type { AntAction, AntBrain, SensorInput } from './types.ts';

function noopAction(stateLabel: AntAction['stateLabel'] = 'exploring'): AntAction {
  return {
    turnDelta: 0,
    speedFactor: 0.5,
    pickupFood: false,
    pickupDebris: false,
    dropCargo: false,
    dig: false,
    emitChannel: null,
    emitAmount: 0,
    shareEnergy: false,
    triggerUTurn: false,
    stateLabel,
  };
}

describe('AntColonyWorld biological simulation (v0.2)', () => {
  it('enforces strict local sensory isolation in AntBrain inputs', () => {
    let seenInput: SensorInput | null = null;
    const spyBrain: AntBrain = {
      name: 'SpyBrain',
      decide(input: SensorInput): AntAction {
        seenInput = input;
        return noopAction();
      },
    };

    const world = new AntColonyWorld({ initialAnts: 5, seed: 101 }, spyBrain, 'subterranean_colony');
    world.tick();

    expect(seenInput).not.toBeNull();
    const keys = Object.keys(seenInput!).sort();
    expect(keys).toEqual(['antennae', 'contact', 'internal', 'randomA', 'randomB', 'underfoot']);
    expect('x' in seenInput!.internal).toBe(false);
    expect('y' in seenInput!.internal).toBe(false);
    expect('nestX' in seenInput!.internal).toBe(false);
    expect(typeof seenInput!.underfoot.openNeighbors).toBe('number');
    expect(typeof seenInput!.antennae.center.isDirt).toBe('boolean');
  });

  it('is 100% deterministic for identical seeds', () => {
    const a = new AntColonyWorld({ initialAnts: 60, seed: 777 }, undefined, 'subterranean_colony');
    const b = new AntColonyWorld({ initialAnts: 60, seed: 777 }, undefined, 'subterranean_colony');

    for (let i = 0; i < 120; i++) {
      a.tick();
      b.tick();
    }

    expect(a.getTelemetry()).toEqual(b.getTelemetry());
    expect(a.ants[0].x).toBe(b.ants[0].x);
    expect(a.ants[0].y).toBe(b.ants[0].y);
    expect(a.ants[0].angle).toBe(b.ants[0].angle);
  });

  it('exhibits emergent foraging and food delivery in open_meadow without global coordinates', () => {
    const world = new AntColonyWorld({ initialAnts: 260, seed: 42019 }, undefined, 'open_meadow');
    const initialFood = world.grid.totalFoodRemaining();

    for (let i = 0; i < 1200; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    expect(telemetry.foodRemaining).toBeLessThan(initialFood);
    expect(telemetry.totalDelivered).toBeGreaterThan(15);
    expect(telemetry.followingCount + telemetry.returningCount).toBeGreaterThan(0);
  });

  it('excavates tunnels, hauls dirt to spoil piles, and forages in subterranean_colony', () => {
    const world = new AntColonyWorld(
      { initialAnts: 240, seed: 42019 },
      undefined,
      'subterranean_colony',
    );
    const initialDebris = world.grid.totalDebrisCount();

    for (let i = 0; i < 900; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    // Workers genuinely excavate compact soil cells into open tunnels
    expect(telemetry.cellsDug).toBeGreaterThan(40);
    // Excavated dirt is hauled out and deposited as spoil/debris mounds
    expect(telemetry.debrisCount).toBeGreaterThan(initialDebris + 20);
    // Foraging still works concurrently through the entrance shaft / newly opened tunnels
    expect(telemetry.totalDelivered).toBeGreaterThan(5);
  });

  it('keeps pheromones (including DIG) bounded and evaporates cleanly when no ants emit', () => {
    const idleBrain: AntBrain = {
      name: 'Idle',
      decide: () => ({ ...noopAction('resting'), speedFactor: 0 }),
    };

    const world = new AntColonyWorld({ initialAnts: 1, seed: 12 }, idleBrain, 'open_meadow');
    world.grid.depositPheromone('food', 50, 50, 0.9);
    world.grid.depositPheromone('dig', 60, 60, 0.9);

    const beforeFood = world.grid.samplePheromone('food', 50, 50);
    const beforeDig = world.grid.samplePheromone('dig', 60, 60);
    expect(beforeFood).toBeGreaterThan(0.8);
    expect(beforeDig).toBeGreaterThan(0.8);

    for (let i = 0; i < 80; i++) {
      world.tick();
    }

    const afterFood = world.grid.samplePheromone('food', 50, 50);
    const afterDig = world.grid.samplePheromone('dig', 60, 60);
    expect(afterFood).toBeLessThan(beforeFood);
    expect(afterDig).toBeLessThan(beforeDig);
    expect(afterFood).toBeGreaterThanOrEqual(0);
    expect(afterDig).toBeGreaterThanOrEqual(0);
  });
});
