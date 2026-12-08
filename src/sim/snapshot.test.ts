import { describe, expect, it } from 'vitest';
import { ANT_PACK_STRIDE, buildWorldSnapshot } from './snapshot.ts';
import { AntColonyWorld } from './world.ts';

describe('WorldSnapshot transferable packing (v0.5)', () => {
  it('packs grid fields, ants, queen, brood, intruders, and selected ant accurately', () => {
    const world = new AntColonyWorld({ initialAnts: 40, seed: 5150 }, undefined, 'subterranean_colony');
    world.spawnIntruder(world.nestX, world.nestY - 12);
    world.tick();

    const targetId = world.ants[3].id;
    const { snapshot, transferables } = buildWorldSnapshot(world, targetId, 0.42);

    expect(snapshot.width).toBe(world.config.width);
    expect(snapshot.height).toBe(world.config.height);
    expect(snapshot.antCount).toBe(world.ants.length);
    expect(snapshot.packedAnts.length).toBe(world.ants.length * ANT_PACK_STRIDE);
    expect(snapshot.selectedAnt?.id).toBe(targetId);
    expect(snapshot.selectedAnt?.lastSensor).not.toBeNull();
    expect(snapshot.brood.length).toBe(world.brood.length);
    expect(snapshot.intruders.length).toBe(world.intruders.length);
    expect(snapshot.tickMs).toBe(0.42);
    // 14 grid buffers (terrain, soil, food, storedSeeds, water, debris, humidity, temperature, light, 5 pheromones) + 1 packed ants buffer = 15 transferables
    expect(transferables.length).toBe(15);
  });
});
