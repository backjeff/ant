import { describe, expect, it } from 'vitest';
import { AntColonyWorld } from './world.ts';
import type { AntAction, AntBrain, SensorInput } from './types.ts';

function noopAction(stateLabel: AntAction['stateLabel'] = 'exploring'): AntAction {
  return {
    turnDelta: 0,
    speedFactor: 0.5,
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
    emitChannel: null,
    emitAmount: 0,
    shareEnergy: false,
    exciteNeighbors: false,
    triggerUTurn: false,
    stateLabel,
  };
}

describe('AntColonyWorld biological simulation (v0.7)', () => {
  it('enforces strict local sensory isolation in AntBrain inputs', () => {
    let seenInput: SensorInput | null = null;
    const spyBrain: AntBrain = {
      name: 'SpyBrain',
      decide(input: SensorInput): AntAction {
        seenInput = input;
        return noopAction();
      },
    };

    const world = new AntColonyWorld({ initialAnts: 5, seed: 101 }, spyBrain, 'messor_formicarium');
    world.tick();

    expect(seenInput).not.toBeNull();
    const keys = Object.keys(seenInput!).sort();
    expect(keys).toEqual(['antennae', 'contact', 'internal', 'randomA', 'randomB', 'underfoot']);
    expect('x' in seenInput!.internal).toBe(false);
    expect('y' in seenInput!.internal).toBe(false);
    expect('nestX' in seenInput!.internal).toBe(false);
    expect(['worker', 'soldier']).toContain(seenInput!.internal.caste);
    expect(typeof seenInput!.internal.isScout).toBe('boolean');
    expect(typeof seenInput!.internal.forageExcitement).toBe('number');
    expect(typeof seenInput!.antennae.center.hasIntruder).toBe('boolean');
    expect(typeof seenInput!.underfoot.hasHungryBrood).toBe('boolean');
    expect(typeof seenInput!.underfoot.humidity).toBe('number');
    expect(typeof seenInput!.underfoot.temperature).toBe('number');
    expect(typeof seenInput!.underfoot.light).toBe('number');
  });

  it('is 100% deterministic for identical seeds', () => {
    const a = new AntColonyWorld({ initialAnts: 60, seed: 777 }, undefined, 'messor_formicarium');
    const b = new AntColonyWorld({ initialAnts: 60, seed: 777 }, undefined, 'messor_formicarium');

    for (let i = 0; i < 120; i++) {
      a.tick();
      b.tick();
    }

    expect(a.getTelemetry()).toEqual(b.getTelemetry());
    expect(a.ants[0].x).toBe(b.ants[0].x);
    expect(a.ants[0].y).toBe(b.ants[0].y);
    expect(a.queen.x).toBe(b.queen.x);
    expect(a.queen.y).toBe(b.queen.y);
    expect(a.brood.length).toBe(b.brood.length);
  });

  it('keeps an inactive nest reserve with few scouts when Outworld is empty, then recruits rapidly when seeds appear', () => {
    const world = new AntColonyWorld({ initialAnts: 220, seed: 42019 }, undefined, 'messor_formicarium');
    // Remove Outworld food to measure baseline calm scout patrol vs inactive reserve
    world.grid.food.fill(0);

    for (let i = 0; i < 320; i++) {
      world.tick();
    }
    const calm = world.getTelemetry();
    // Majority rests calmly inside dark labyrinth; only a small scout contingent patrols outside
    expect(calm.restingCount).toBeGreaterThan(70);
    expect(calm.scoutsOutCount).toBeLessThan(Math.floor(calm.antCount * 0.28));

    // Now drop fresh seeds in the Outworld -> scouts discover & recruit reserve workers!
    world.grid.paintCircleFood(168, 66, 8, 9);
    for (let i = 0; i < 650; i++) {
      world.tick();
    }
    const recruited = world.getTelemetry();
    expect(recruited.totalDelivered).toBeGreaterThan(8);
    expect(recruited.storedSeeds).toBeGreaterThan(4);
  });

  it('emergently zones Messor barbarus Queen (dark+humid), brood, and dry seed granaries in messor_formicarium', () => {
    const world = new AntColonyWorld({ initialAnts: 220, seed: 42019 }, undefined, 'messor_formicarium');
    const startQueenHum = world.grid.sampleHumidity(world.queen.x, world.queen.y);
    const initialFood = world.grid.totalFoodRemaining();

    for (let i = 0; i < 1200; i++) {
      world.tick();
    }

    const telemetry = world.getTelemetry();
    // Queen autonomously migrated uphill into a darker, significantly more humid chamber
    expect(telemetry.queenLight).toBeLessThan(0.30);
    expect(telemetry.queenHumidity).toBeGreaterThan(startQueenHum + 0.12);
    expect(telemetry.queenHumidity).toBeGreaterThan(0.50);
    // Workers foraged seeds from the bright Outworld and stored them inside dark dry interior chambers (never jammed in the doorway!)
    expect(telemetry.foodRemaining).toBeLessThan(initialFood);
    expect(telemetry.storedSeeds).toBeGreaterThan(15);
    let seedXSum = 0;
    let seedWeight = 0;
    for (let y = 0; y < world.grid.height; y++) {
      for (let x = 0; x < world.grid.width; x++) {
        const s = world.grid.storedSeeds[y * world.grid.width + x];
        if (s >= 1) {
          seedXSum += x * s;
          seedWeight += s;
        }
      }
    }
    expect(seedWeight).toBeGreaterThan(10);
    expect(seedXSum / seedWeight).toBeLessThan(130);
    // Nurses actively relocated brood along local microclimate gradients
    expect(telemetry.broodMoved).toBeGreaterThan(0);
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

  it('causes real starvation and deaths when a colony has no food', () => {
    const starving = new AntColonyWorld({ initialAnts: 80, seed: 31415 }, undefined, 'messor_formicarium');
    starving.grid.food.fill(0);
    starving.colonyFood = 0;

    for (let i = 0; i < 5200; i++) {
      starving.tick();
    }
    const starvedTelemetry = starving.getTelemetry();
    expect(starvedTelemetry.starvedCount).toBeGreaterThan(15);
    expect(starvedTelemetry.totalDeaths).toBeGreaterThan(20);
  }, 20000);

  it('sustains and grows a fed colony via physical seed milling, hydration, trophallaxis, and Queen/brood feeding', () => {
    const fed = new AntColonyWorld({ initialAnts: 200, seed: 42019 }, undefined, 'messor_formicarium');
    for (let i = 0; i < 2000; i++) {
      fed.tick();
    }
    const fedTelemetry = fed.getTelemetry();
    expect(fedTelemetry.queenAlive).toBe(true);
    expect(fedTelemetry.antCount).toBeGreaterThanOrEqual(200);
    expect(fedTelemetry.dehydratedCount).toBe(0);
    expect(fedTelemetry.seedsMilled).toBeGreaterThan(20);
    expect(fedTelemetry.trophallaxisEvents).toBeGreaterThan(200);
    expect(fedTelemetry.hatchedCount).toBeGreaterThan(5);
  }, 20000);
});
