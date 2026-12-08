import type {
  AntAgent,
  AntBehaviorState,
  BroodEntity,
  CargoKind,
  IntruderEntity,
  QueenEntity,
  WorldTelemetry,
} from './types.ts';
import type { AntColonyWorld } from './world.ts';

export const ANT_PACK_STRIDE = 7;

export const STATE_TO_CODE: Record<AntBehaviorState, number> = {
  exploring: 0,
  following_food: 1,
  returning_home: 2,
  digging: 3,
  carrying_dirt: 4,
  cleaning: 5,
  nursing: 6,
  defending: 7,
  resting: 8,
  alarmed: 9,
  storing_seed: 10,
  moving_brood: 11,
  drinking: 12,
  eating: 13,
};

export const CARGO_TO_CODE: Record<CargoKind, number> = {
  none: 0,
  food: 1,
  dirt: 2,
  debris: 3,
  egg: 4,
  larva: 5,
  pupa: 6,
};

/**
 * Compact, Transferable snapshot of the simulation world sent from `simWorker`
 * to the Canvas rendering thread without blocking UI frames.
 */
export interface WorldSnapshot {
  readonly width: number;
  readonly height: number;
  readonly nestX: number;
  readonly nestY: number;
  readonly nestRadius: number;
  readonly hasMicroclimate: boolean;
  readonly antennaReach: number;
  readonly antennaAngle: number;
  readonly terrain: Uint8Array;
  readonly soil: Float32Array;
  readonly food: Float32Array;
  readonly storedSeeds: Float32Array;
  readonly water: Float32Array;
  readonly debris: Float32Array;
  readonly humidity: Float32Array;
  readonly temperature: Float32Array;
  readonly light: Float32Array;
  readonly home: Float32Array;
  readonly foodPheromone: Float32Array;
  readonly digPheromone: Float32Array;
  readonly broodPheromone: Float32Array;
  readonly alarm: Float32Array;
  /** Packed Float32Array: [id, x, y, angle, casteCode(0=w,1=s), cargoCode, stateCode] */
  readonly packedAnts: Float32Array;
  readonly antCount: number;
  readonly queen: QueenEntity;
  readonly brood: BroodEntity[];
  readonly intruders: IntruderEntity[];
  readonly telemetry: WorldTelemetry;
  readonly selectedAnt: AntAgent | null;
  readonly brainName: string;
  readonly tickMs: number;
}

export function buildWorldSnapshot(
  world: AntColonyWorld,
  selectedAntId: number | null,
  tickMs: number,
): { snapshot: WorldSnapshot; transferables: ArrayBuffer[] } {
  const g = world.grid;
  const terrain = new Uint8Array(g.terrain);
  const soil = new Float32Array(g.soil);
  const food = new Float32Array(g.food);
  const storedSeeds = new Float32Array(g.storedSeeds);
  const water = new Float32Array(g.water);
  const debris = new Float32Array(g.debris);
  const humidity = new Float32Array(g.humidity);
  const temperature = new Float32Array(g.temperature);
  const light = new Float32Array(g.light);
  const home = new Float32Array(g.home);
  const foodPheromone = new Float32Array(g.foodPheromone);
  const digPheromone = new Float32Array(g.digPheromone);
  const broodPheromone = new Float32Array(g.broodPheromone);
  const alarm = new Float32Array(g.alarm);

  const count = world.ants.length;
  const packedAnts = new Float32Array(count * ANT_PACK_STRIDE);
  let selectedAnt: AntAgent | null = null;

  for (let i = 0; i < count; i++) {
    const a = world.ants[i];
    if (a.id === selectedAntId) {
      selectedAnt = a;
    }
    const base = i * ANT_PACK_STRIDE;
    packedAnts[base] = a.id;
    packedAnts[base + 1] = a.x;
    packedAnts[base + 2] = a.y;
    packedAnts[base + 3] = a.angle;
    packedAnts[base + 4] = a.caste === 'soldier' ? 1 : 0;
    packedAnts[base + 5] = CARGO_TO_CODE[a.cargo];
    packedAnts[base + 6] = STATE_TO_CODE[a.state];
  }

  if (!selectedAnt && count > 0) {
    selectedAnt = world.ants[0];
  }

  const snapshot: WorldSnapshot = {
    width: world.config.width,
    height: world.config.height,
    nestX: world.nestX,
    nestY: world.nestY,
    nestRadius: world.nestRadius,
    hasMicroclimate: g.hasMicroclimate,
    antennaReach: world.config.antennaReach,
    antennaAngle: world.config.antennaAngle,
    terrain,
    soil,
    food,
    storedSeeds,
    water,
    debris,
    humidity,
    temperature,
    light,
    home,
    foodPheromone,
    digPheromone,
    broodPheromone,
    alarm,
    packedAnts,
    antCount: count,
    queen: { ...world.queen },
    brood: world.brood.map((b) => ({ ...b })),
    intruders: world.intruders.map((intr) => ({ ...intr })),
    telemetry: world.getTelemetry(),
    selectedAnt: selectedAnt ? { ...selectedAnt } : null,
    brainName: world.getBrain().name,
    tickMs,
  };

  const transferables: ArrayBuffer[] = [
    terrain.buffer,
    soil.buffer,
    food.buffer,
    storedSeeds.buffer,
    water.buffer,
    debris.buffer,
    humidity.buffer,
    temperature.buffer,
    light.buffer,
    home.buffer,
    foodPheromone.buffer,
    digPheromone.buffer,
    broodPheromone.buffer,
    alarm.buffer,
    packedAnts.buffer,
  ];

  return { snapshot, transferables };
}
