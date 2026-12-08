import type { AntAction, AntBrain, AntBehaviorState, SensorInput } from '../types.ts';

/**
 * Pure biological reactive + finite-state + Braitenberg antenna brain.
 *
 * Notice that this module imports ONLY `SensorInput` and `AntAction` types.
 * It has zero access to the simulation world, global coordinates, or other ants.
 */
export class BiologicalBrain implements AntBrain {
  readonly name = 'Biológico (Antenas + Estigmergia)';

  decide(input: SensorInput): AntAction {
    const { antennae, underfoot, contact, internal, randomA, randomB } = input;
    const { left, center, right } = antennae;

    const shareEnergy =
      contact.touchedAnt && internal.energy > 0.72 && contact.otherEnergy < 0.48;

    // 1. Reflexive U-turn right after picking up food or dropping food in nest
    if (internal.uTurnTicks > 0) {
      return {
        turnDelta: 1.05,
        speedFactor: 0.35,
        pickupFood: false,
        dropFood: false,
        emitChannel: internal.carryingFood ? 'food' : 'home',
        emitAmount: internal.carryingFood ? 0.8 : 0.3,
        shareEnergy: false,
        triggerUTurn: false,
        stateLabel: internal.carryingFood ? 'returning_home' : 'exploring',
      };
    }

    // 2. Tactile obstacle avoidance (strictly from antenna feelers)
    if (center.blocked || (left.blocked && right.blocked)) {
      let avoidTurn: number;
      if (!left.blocked && right.blocked) {
        avoidTurn = -0.58;
      } else if (left.blocked && !right.blocked) {
        avoidTurn = 0.58;
      } else {
        avoidTurn = randomA < 0.5 ? -0.78 : 0.78;
      }
      return {
        turnDelta: avoidTurn,
        speedFactor: 0.45,
        pickupFood: false,
        dropFood: false,
        emitChannel: internal.carryingFood ? 'food' : 'home',
        emitAmount: internal.carryingFood ? this.foodDeposit(internal.stepsSinceFood) : this.homeDeposit(internal.stepsSinceNest),
        shareEnergy,
        triggerUTurn: false,
        stateLabel: internal.carryingFood ? 'returning_home' : 'exploring',
      };
    }

    // Gentle wall-gliding reflex when only one lateral antenna touches rock
    let wallBias = 0;
    if (left.blocked && !right.blocked) {
      wallBias = 0.28;
    } else if (right.blocked && !left.blocked) {
      wallBias = -0.28;
    }

    // 3. Alarm pheromone response (flee downhill from alarm peak)
    const maxAlarm = Math.max(left.alarm, center.alarm, right.alarm, underfoot.alarm);
    if (maxAlarm > 0.08) {
      let alarmTurn = (randomA - 0.5) * 0.45;
      if (left.alarm > right.alarm + 0.01) {
        alarmTurn += 0.34; // turn away from left alarm
      } else if (right.alarm > left.alarm + 0.01) {
        alarmTurn -= 0.34; // turn away from right alarm
      } else if (center.alarm >= underfoot.alarm) {
        alarmTurn += randomB < 0.5 ? -0.5 : 0.5;
      }
      return {
        turnDelta: alarmTurn + wallBias,
        speedFactor: 1.32,
        pickupFood: false,
        dropFood: false,
        emitChannel: maxAlarm > 0.42 ? 'alarm' : null,
        emitAmount: maxAlarm > 0.42 ? 0.32 : 0,
        shareEnergy: false,
        triggerUTurn: false,
        stateLabel: 'alarmed',
      };
    }

    // 4. Carrying food -> deliver to nest using strictly local HOME gradient
    if (internal.carryingFood) {
      if (underfoot.isNest) {
        return {
          turnDelta: 0,
          speedFactor: 0.25,
          pickupFood: false,
          dropFood: true,
          emitChannel: 'food',
          emitAmount: 0.72,
          shareEnergy: true,
          triggerUTurn: true,
          stateLabel: 'returning_home',
        };
      }

      const emitAmount = this.foodDeposit(internal.stepsSinceFood);

      // Direct tactile/chemical contact with nest entrance
      if (center.isNest) {
        return {
          turnDelta: wallBias,
          speedFactor: 1.0,
          pickupFood: false,
          dropFood: false,
          emitChannel: 'food',
          emitAmount,
          shareEnergy,
          triggerUTurn: false,
          stateLabel: 'returning_home',
        };
      }
      if (left.isNest && !right.isNest) {
        return {
          turnDelta: -0.36,
          speedFactor: 0.95,
          pickupFood: false,
          dropFood: false,
          emitChannel: 'food',
          emitAmount,
          shareEnergy,
          triggerUTurn: false,
          stateLabel: 'returning_home',
        };
      }
      if (right.isNest && !left.isNest) {
        return {
          turnDelta: 0.36,
          speedFactor: 0.95,
          pickupFood: false,
          dropFood: false,
          emitChannel: 'food',
          emitAmount,
          shareEnergy,
          triggerUTurn: false,
          stateLabel: 'returning_home',
        };
      }

      // Climb local HOME pheromone gradient via 3-antenna Braitenberg steering
      const turn = this.steerAlongGradient(
        left.home,
        center.home,
        right.home,
        underfoot.home,
        0.002,
        internal.wanderNoise * 0.65,
        randomA,
        randomB,
      );

      return {
        turnDelta: turn + wallBias,
        speedFactor: 0.96,
        pickupFood: false,
        dropFood: false,
        emitChannel: 'food',
        emitAmount,
        shareEnergy,
        triggerUTurn: false,
        stateLabel: 'returning_home',
      };
    }

    // 5. Not carrying food -> forage!
    if (underfoot.hasFood) {
      return {
        turnDelta: 0,
        speedFactor: 0.2,
        pickupFood: true,
        dropFood: false,
        emitChannel: 'food',
        emitAmount: 0.95,
        shareEnergy: false,
        triggerUTurn: true,
        stateLabel: 'returning_home',
      };
    }

    // Rest briefly in nest if energy is depleted
    if (underfoot.isNest && internal.energy < 0.45) {
      return {
        turnDelta: (randomA - 0.5) * 0.4,
        speedFactor: 0.18,
        pickupFood: false,
        dropFood: false,
        emitChannel: 'home',
        emitAmount: 0.25,
        shareEnergy: false,
        triggerUTurn: false,
        stateLabel: 'resting',
      };
    }

    const homeAmount = this.homeDeposit(internal.stepsSinceNest);

    // Direct antennal touch with food source
    if (center.hasFood) {
      return {
        turnDelta: wallBias,
        speedFactor: 1.05,
        pickupFood: false,
        dropFood: false,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        triggerUTurn: false,
        stateLabel: 'following_food',
      };
    }
    if (left.hasFood && !right.hasFood) {
      return {
        turnDelta: -0.38,
        speedFactor: 1.0,
        pickupFood: false,
        dropFood: false,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        triggerUTurn: false,
        stateLabel: 'following_food',
      };
    }
    if (right.hasFood && !left.hasFood) {
      return {
        turnDelta: 0.38,
        speedFactor: 1.0,
        pickupFood: false,
        dropFood: false,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        triggerUTurn: false,
        stateLabel: 'following_food',
      };
    }

    // Check FOOD pheromone concentration against individual response threshold
    const maxFoodPheromone = Math.max(left.food, center.food, right.food);
    let stateLabel: AntBehaviorState = 'exploring';
    let turnDelta: number;

    if (maxFoodPheromone > internal.foodThreshold) {
      stateLabel = 'following_food';
      // Small exploratory jitter keeps trails adaptable and lets ants discover shorter paths
      const noiseScale = internal.wanderNoise * 0.55;
      turnDelta = this.steerAlongGradient(
        left.food,
        center.food,
        right.food,
        underfoot.food,
        internal.foodThreshold * 0.5,
        noiseScale,
        randomA,
        randomB,
      );
    } else {
      // Exploring: correlated random walk + slight outward bias if still near strong nest odor
      let drift = (randomA - 0.5) * 2 * internal.wanderNoise;

      // If walking deep inside nest or right at nest edge, gently head downhill from HOME to disperse
      if (underfoot.isNest || underfoot.home > 0.72) {
        if (left.home < right.home - 0.02) {
          drift -= 0.14;
        } else if (right.home < left.home - 0.02) {
          drift += 0.14;
        }
      }

      // Antennal contact with a returning food-carrier excites curiosity
      if (contact.touchedAnt && contact.otherCarryingFood) {
        drift += (randomB - 0.5) * 0.35;
      }

      turnDelta = drift;
    }

    return {
      turnDelta: turnDelta + wallBias,
      speedFactor: stateLabel === 'following_food' ? 1.04 : 0.98,
      pickupFood: false,
      dropFood: false,
      emitChannel: 'home',
      emitAmount: homeAmount,
      shareEnergy,
      triggerUTurn: false,
      stateLabel,
    };
  }

  /**
   * Braitenberg 3-sensor uphill chemotaxis.
   * Uses strictly the 3 local antenna samples + underfoot value to climb a gradient.
   */
  private steerAlongGradient(
    left: number,
    center: number,
    right: number,
    underfoot: number,
    minSignal: number,
    noise: number,
    randomA: number,
    randomB: number,
  ): number {
    const jitter = (randomA - 0.5) * 2 * noise;
    const total = left + center + right;

    if (total < minSignal) {
      // Lost trail: wider local search
      return (randomA - 0.5) * 2 * Math.max(noise * 1.9, 0.34);
    }

    // Center antenna is strongest -> keep heading straight with tiny jitter
    if (center >= left && center >= right && center >= underfoot * 0.92) {
      return jitter * 0.45;
    }

    // Clear lateral preference
    const diff = right - left;
    const norm = Math.max(total, 0.001);
    const lateralSignal = diff / norm;

    if (Math.abs(lateralSignal) > 0.06) {
      const steer = Math.max(-0.42, Math.min(0.42, lateralSignal * 0.65));
      return steer + jitter * 0.4;
    }

    // Facing downhill (ahead is noticeably weaker than underfoot) -> curve decisively to re-align
    if (Math.max(left, center, right) < underfoot * 0.88) {
      return (randomB < 0.5 ? -0.36 : 0.36) + jitter * 0.3;
    }

    return jitter;
  }

  private homeDeposit(stepsSinceNest: number): number {
    if (stepsSinceNest > 420) return 0;
    return Math.max(0.012, 0.62 * Math.exp(-stepsSinceNest / 200));
  }

  private foodDeposit(stepsSinceFood: number): number {
    if (stepsSinceFood > 380) return 0;
    return Math.max(0.03, 0.85 * Math.exp(-stepsSinceFood / 195));
  }
}
