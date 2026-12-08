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
    feedBrood: false,
    attack: false,
    emitChannel: null,
    emitAmount: 0,
    shareEnergy: false,
    triggerUTurn: false,
    stateLabel,
  };
}

describe('AntColonyWorld biological simulation (v0.3)', () => {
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
    expect(['worker', 'soldier']).toContain(seenInput!.internal.caste);
    expect(typeof seenInput!.antennae.center.hasIntruder).toBe('boolean');
    expect(typeof seenInput!.underfoot.hasHungryBrood).toBe('boolean');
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
    expect(a.brood.length).toBe(b.brood.length);
  });

  it('exhibits emergent foraging and food delivery in open_meadow without global coordinates', () => {
    const world = new AntColonyWorld({ initialAnts: 240, seed: 42019 }, undefined, 'open_meadow');
    const initialFood = world.grid.totalFoodRemaining();

    for (let i = 0; i < 1100; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    expect(telemetry.foodRemaining).toBeLessThan(initialFood);
    expect(telemetry.totalDelivered).toBeGreaterThan(15);
    expect(telemetry.followingCount + telemetry.returningCount).toBeGreaterThan(0);
  });

  it('excavates tunnels, hauls dirt, and completes full brood metamorphosis in subterranean_colony', () => {
    const world = new AntColonyWorld(
      { initialAnts: 220, seed: 42019 },
      undefined,
      'subterranean_colony',
    );
    const initialDebris = world.grid.totalDebrisCount();

    for (let i = 0; i < 900; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    expect(telemetry.cellsDug).toBeGreaterThan(35);
    expect(telemetry.debrisCount).toBeGreaterThan(initialDebris + 15);
    expect(telemetry.totalDelivered).toBeGreaterThan(5);
    // Queen lays new eggs & nurses feed larvae through pupation into hatched adult ants
    expect(world.queen.eggsLaid).toBeGreaterThan(0);
    expect(telemetry.hatchedCount).toBeGreaterThanOrEqual(3);
    expect(telemetry.soldierCount).toBeGreaterThan(0);
    expect(telemetry.workerCount).toBeGreaterThan(0);
  });

  it('mobilizes soldiers uphill along ALARM pheromone to defeat a local intruder and convert it to food', () => {
    const world = new AntColonyWorld({ initialAnts: 200, seed: 90210 }, undefined, 'open_meadow');

    // Drop an intruder beetle near the nest perimeter
    const intr = world.spawnIntruder(world.nestX + 12, world.nestY);
    expect(intr).not.toBeNull();

    let sawAlarmPheromone = false;
    for (let i = 0; i < 500; i++) {
      world.tick();
      if (world.recentAlarmMemory > 0.05) {
        sawAlarmPheromone = true;
      }
      if (world.intrudersDefeated > 0) break;
    }

    expect(sawAlarmPheromone).toBe(true);
    expect(world.intrudersDefeated).toBeGreaterThanOrEqual(1);
    expect(world.intruders.length).toBe(0);
  });

  it('keeps pheromones (including DIG and BROOD) bounded and evaporates cleanly', () => {
    const idleBrain: AntBrain = {
      name: 'Idle',
      decide: () => ({ ...noopAction('resting'), speedFactor: 0 }),
    };

    const world = new AntColonyWorld({ initialAnts: 1, seed: 12 }, idleBrain, 'open_meadow');
    world.brood.length = 0; // silence starter larvae for pure evaporation test
    world.grid.depositPheromone('food', 50, 50, 0.9);
    world.grid.depositPheromone('dig', 60, 60, 0.9);
    world.grid.depositPheromone('brood', 70, 70, 0.9);

    const beforeFood = world.grid.samplePheromone('food', 50, 50);
    const beforeDig = world.grid.samplePheromone('dig', 60, 60);
    const beforeBrood = world.grid.samplePheromone('brood', 70, 70);

    for (let i = 0; i < 80; i++) {
      world.tick();
    }

    expect(world.grid.samplePheromone('food', 50, 50)).toBeLessThan(beforeFood);
    expect(world.grid.samplePheromone('dig', 60, 60)).toBeLessThan(beforeDig);
    expect(world.grid.samplePheromone('brood', 70, 70)).toBeLessThan(beforeBrood);
  });
});
