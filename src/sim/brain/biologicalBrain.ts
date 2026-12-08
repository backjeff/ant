import type { AntAction, AntBrain, AntBehaviorState, SensorInput } from '../types.ts';

function idleAction(
  overrides: Partial<AntAction> & { stateLabel: AntBehaviorState },
): AntAction {
  return {
    turnDelta: 0,
    speedFactor: 0.95,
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
    ...overrides,
  };
}

/**
 * Pure biological reactive + finite-state + Braitenberg antenna brain (v0.3).
 *
 * Imports ONLY `SensorInput` and `AntAction` types.
 * Zero access to world state, global coordinates, or intruder locations.
 * Supports:
 * - Adaptive caste roles (worker polymorphism vs soldier defense)
 * - Uphill ALARM interception (soldiers) vs downhill ALARM evacuation (workers)
 * - Local BROOD pheromone nursing & larval feeding
 * - Stigmergic tunnel excavation, dirt hauling, refuse cleaning, and foraging
 */
export class BiologicalBrain implements AntBrain {
  readonly name = 'Biológico v0.3 (Castas + Cria + Defesa)';

  decide(input: SensorInput): AntAction {
    const { antennae, underfoot, contact, internal, randomA, randomB } = input;
    const { left, center, right } = antennae;
    const isSoldier = internal.caste === 'soldier';

    const shareEnergy =
      contact.touchedAnt && internal.energy > 0.72 && contact.otherEnergy < 0.48;

    // 1. Direct local intruder contact / antennal detection (highest priority!)
    const seesIntruder =
      contact.touchedIntruder || left.hasIntruder || center.hasIntruder || right.hasIntruder;

    if (seesIntruder) {
      if (isSoldier) {
        let strikeTurn = 0;
        if (left.hasIntruder && !right.hasIntruder) strikeTurn = -0.35;
        else if (right.hasIntruder && !left.hasIntruder) strikeTurn = 0.35;
        return idleAction({
          turnDelta: strikeTurn,
          speedFactor: contact.touchedIntruder ? 0.35 : 1.32,
          attack: true,
          emitChannel: 'alarm',
          emitAmount: 0.95,
          stateLabel: 'defending',
        });
      }

      // Workers raise loud chemical alarm, nip briefly if touched, and evade
      let evadeTurn = (randomA - 0.5) * 0.6;
      if (left.hasIntruder) evadeTurn = 0.65;
      else if (right.hasIntruder) evadeTurn = -0.65;
      else evadeTurn = randomB < 0.5 ? -0.85 : 0.85;

      return idleAction({
        turnDelta: evadeTurn,
        speedFactor: 1.25,
        attack: contact.touchedIntruder,
        emitChannel: 'alarm',
        emitAmount: 1.0,
        stateLabel: 'alarmed',
      });
    }

    // 2. Reflexive U-turn after picking up food, biting dirt, or dropping cargo
    if (internal.uTurnTicks > 0) {
      const stateLabel: AntBehaviorState =
        internal.cargo === 'food'
          ? 'returning_home'
          : internal.cargo === 'dirt'
            ? 'carrying_dirt'
            : internal.cargo === 'debris'
              ? 'cleaning'
              : 'exploring';

      return idleAction({
        turnDelta: 1.05,
        speedFactor: 0.35,
        emitChannel:
          internal.cargo === 'food'
            ? 'food'
            : internal.cargo === 'dirt'
              ? 'dig'
              : 'home',
        emitAmount:
          internal.cargo === 'food'
            ? 0.8
            : internal.cargo === 'dirt'
              ? 0.45
              : 0.3,
        stateLabel,
      });
    }

    const wallBias = this.lateralWallBias(left.blocked, right.blocked);

    // 3. ALARM pheromone gradient:
    //    - Soldiers rush UPHILL toward the threat to intercept it!
    //    - Workers scatter DOWNHILL away from danger!
    const maxAlarm = Math.max(left.alarm, center.alarm, right.alarm, underfoot.alarm);
    if (isSoldier && maxAlarm > 0.03) {
      if (center.blocked || (left.blocked && right.blocked)) {
        const avoidTurn = !left.blocked && right.blocked ? -0.6 : left.blocked && !right.blocked ? 0.6 : randomA < 0.5 ? -0.8 : 0.8;
        return idleAction({
          turnDelta: avoidTurn,
          speedFactor: 0.55,
          stateLabel: 'defending',
        });
      }
      const interceptTurn = this.steerAlongGradient(
        left.alarm,
        center.alarm,
        right.alarm,
        underfoot.alarm,
        0.005,
        internal.wanderNoise * 0.45,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: interceptTurn + wallBias,
        speedFactor: 1.35,
        emitChannel: maxAlarm > 0.55 ? 'alarm' : null,
        emitAmount: maxAlarm > 0.55 ? 0.25 : 0,
        stateLabel: 'defending',
      });
    }

    if (!isSoldier && maxAlarm > 0.08) {
      let alarmTurn = (randomA - 0.5) * 0.45;
      if (left.alarm > right.alarm + 0.01) alarmTurn += 0.34;
      else if (right.alarm > left.alarm + 0.01) alarmTurn -= 0.34;
      else if (center.alarm >= underfoot.alarm) alarmTurn += randomB < 0.5 ? -0.5 : 0.5;

      return idleAction({
        turnDelta: alarmTurn + wallBias,
        speedFactor: 1.3,
        emitChannel: maxAlarm > 0.45 ? 'alarm' : null,
        emitAmount: maxAlarm > 0.45 ? 0.28 : 0,
        stateLabel: 'alarmed',
      });
    }

    // 4. Excavate dirt directly ahead (workers only, empty-handed, motivated by stigmergy or threshold)
    if (!isSoldier && internal.cargo === 'none' && center.isDirt && !underfoot.hasFood) {
      const localFoodTrail = Math.max(left.food, center.food, right.food, underfoot.food);
      const localDig = Math.max(left.dig, center.dig, right.dig, underfoot.dig);
      const strongFoodNearby = localFoodTrail > internal.foodThreshold * 2.5;

      const digMotivation =
        (localDig > 0.03 && randomB < 0.74) ||
        (!strongFoodNearby && randomB < (1 - internal.digThreshold) * 0.36);

      if (digMotivation) {
        return idleAction({
          turnDelta: 0,
          speedFactor: 0.2,
          dig: true,
          emitChannel: 'dig',
          emitAmount: 0.85,
          triggerUTurn: true,
          stateLabel: 'digging',
        });
      }
    }

    // 5. Tactile obstacle avoidance
    if (center.blocked || (left.blocked && right.blocked)) {
      let avoidTurn: number;
      if (!left.blocked && right.blocked) {
        avoidTurn = -0.58;
      } else if (left.blocked && !right.blocked) {
        avoidTurn = 0.58;
      } else {
        avoidTurn = randomA < 0.5 ? -0.78 : 0.78;
      }

      const emitChannel =
        internal.cargo === 'food' ? 'food' : internal.cargo === 'none' ? 'home' : null;
      const emitAmount =
        internal.cargo === 'food'
          ? this.foodDeposit(internal.stepsSinceFood)
          : internal.cargo === 'none'
            ? this.homeDeposit(internal.stepsSinceNest)
            : 0;

      const stateLabel: AntBehaviorState =
        internal.cargo === 'food'
          ? 'returning_home'
          : internal.cargo === 'dirt'
            ? 'carrying_dirt'
            : internal.cargo === 'debris'
              ? 'cleaning'
              : 'exploring';

      return idleAction({
        turnDelta: avoidTurn,
        speedFactor: 0.45,
        emitChannel,
        emitAmount,
        shareEnergy,
        stateLabel,
      });
    }

    // 6. Nurse feeding hungry larvae directly underfoot
    if (
      !isSoldier &&
      underfoot.hasHungryBrood &&
      (internal.energy > 0.48 || internal.cargo === 'food')
    ) {
      return idleAction({
        turnDelta: (randomA - 0.5) * 0.35,
        speedFactor: 0.16,
        feedBrood: true,
        emitChannel: 'home',
        emitAmount: 0.22,
        stateLabel: 'nursing',
      });
    }

    // 7. Carrying FOOD -> deliver to nest using local HOME gradient
    if (internal.cargo === 'food') {
      if (underfoot.isNest) {
        return idleAction({
          speedFactor: 0.25,
          dropCargo: true,
          emitChannel: 'food',
          emitAmount: 0.72,
          shareEnergy: true,
          triggerUTurn: true,
          stateLabel: 'returning_home',
        });
      }

      const emitAmount = this.foodDeposit(internal.stepsSinceFood);
      if (center.isNest) {
        return idleAction({
          turnDelta: wallBias,
          speedFactor: 1.0,
          emitChannel: 'food',
          emitAmount,
          shareEnergy,
          stateLabel: 'returning_home',
        });
      }
      if (left.isNest && !right.isNest) {
        return idleAction({
          turnDelta: -0.36,
          speedFactor: 0.95,
          emitChannel: 'food',
          emitAmount,
          shareEnergy,
          stateLabel: 'returning_home',
        });
      }
      if (right.isNest && !left.isNest) {
        return idleAction({
          turnDelta: 0.36,
          speedFactor: 0.95,
          emitChannel: 'food',
          emitAmount,
          shareEnergy,
          stateLabel: 'returning_home',
        });
      }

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

      return idleAction({
        turnDelta: turn + wallBias,
        speedFactor: 0.96,
        emitChannel: 'food',
        emitAmount,
        shareEnergy,
        stateLabel: 'returning_home',
      });
    }

    // 8. Carrying DIRT or DEBRIS -> haul out to open spoil mounds
    if (internal.cargo === 'dirt' || internal.cargo === 'debris') {
      const stateLabel: AntBehaviorState =
        internal.cargo === 'dirt' ? 'carrying_dirt' : 'cleaning';

      const farEnoughFromNest = !underfoot.isNest && underfoot.home < 0.42;
      const onExistingPile = underfoot.hasDebris && farEnoughFromNest && internal.stepsSinceDig > 6;
      const inOpenClearing =
        underfoot.openNeighbors === 4 &&
        !underfoot.isNest &&
        underfoot.home < 0.24 &&
        internal.stepsSinceDig > 14;
      const tiredOfHauling =
        !underfoot.isNest && underfoot.openNeighbors >= 3 && internal.stepsSinceDig > 105;

      if (onExistingPile || inOpenClearing || tiredOfHauling) {
        return idleAction({
          speedFactor: 0.25,
          dropCargo: true,
          triggerUTurn: true,
          stateLabel,
        });
      }

      if (farEnoughFromNest) {
        if (left.hasDebris && !right.hasDebris) {
          return idleAction({ turnDelta: -0.32 + wallBias, speedFactor: 0.92, stateLabel });
        }
        if (right.hasDebris && !left.hasDebris) {
          return idleAction({ turnDelta: 0.32 + wallBias, speedFactor: 0.92, stateLabel });
        }
      }

      let haulTurn = (randomA - 0.5) * 2 * internal.wanderNoise * 0.85;
      const digTotal = left.dig + center.dig + right.dig;
      if (digTotal > 0.01) {
        if (left.dig < right.dig - 0.008) haulTurn -= 0.28;
        else if (right.dig < left.dig - 0.008) haulTurn += 0.28;
        else if (center.dig > underfoot.dig) haulTurn += randomB < 0.5 ? -0.38 : 0.38;
      } else if (underfoot.isNest || underfoot.home > 0.55) {
        if (left.home < right.home - 0.015) haulTurn -= 0.22;
        else if (right.home < left.home - 0.015) haulTurn += 0.22;
      }

      return idleAction({
        turnDelta: haulTurn + wallBias,
        speedFactor: 0.88,
        shareEnergy,
        stateLabel,
      });
    }

    // 9. Empty-handed: pick up food directly underfoot (soldiers rarely carry food unless right on it)
    if (underfoot.hasFood && (!isSoldier || randomB < 0.25)) {
      return idleAction({
        speedFactor: 0.2,
        pickupFood: true,
        emitChannel: 'food',
        emitAmount: 0.95,
        triggerUTurn: true,
        stateLabel: 'returning_home',
      });
    }

    // Clean stray debris inside or right around nest
    if (
      !isSoldier &&
      underfoot.hasDebris &&
      (underfoot.isNest || underfoot.home > 0.52) &&
      randomB < 0.42
    ) {
      return idleAction({
        speedFactor: 0.25,
        pickupDebris: true,
        triggerUTurn: true,
        stateLabel: 'cleaning',
      });
    }

    // Nurse attraction to BROOD pheromone (Response Threshold Model)
    const maxBrood = Math.max(left.brood, center.brood, right.brood);
    if (
      !isSoldier &&
      internal.energy > 0.58 &&
      (left.hasBrood || center.hasBrood || right.hasBrood || maxBrood > internal.broodThreshold * 0.22)
    ) {
      let nurseTurn: number;
      if (center.hasBrood) {
        nurseTurn = 0;
      } else if (left.hasBrood && !right.hasBrood) {
        nurseTurn = -0.34;
      } else if (right.hasBrood && !left.hasBrood) {
        nurseTurn = 0.34;
      } else {
        nurseTurn = this.steerAlongGradient(
          left.brood,
          center.brood,
          right.brood,
          underfoot.brood,
          0.005,
          internal.wanderNoise * 0.55,
          randomA,
          randomB,
        );
      }

      return idleAction({
        turnDelta: nurseTurn + wallBias,
        speedFactor: 0.82,
        emitChannel: 'home',
        emitAmount: 0.25,
        shareEnergy,
        stateLabel: 'nursing',
      });
    }

    // Rest briefly in nest if energy is depleted
    if (underfoot.isNest && internal.energy < 0.45) {
      return idleAction({
        turnDelta: (randomA - 0.5) * 0.4,
        speedFactor: 0.18,
        emitChannel: 'home',
        emitAmount: 0.25,
        stateLabel: 'resting',
      });
    }

    const homeAmount = this.homeDeposit(internal.stepsSinceNest);

    // Soldiers patrol perimeter & tunnels near active trails when no alarm is active
    if (isSoldier) {
      let patrolTurn = (randomA - 0.5) * 2 * internal.wanderNoise * 0.9;
      // Gently stay within colony neighborhood by loosely orbiting mid-range HOME scent
      if (underfoot.home < 0.04 && Math.max(left.home, center.home, right.home) > 0.01) {
        patrolTurn = this.steerAlongGradient(
          left.home,
          center.home,
          right.home,
          underfoot.home,
          0.005,
          internal.wanderNoise * 0.7,
          randomA,
          randomB,
        );
      } else if (underfoot.isNest && randomB < 0.35) {
        if (left.home < right.home - 0.02) patrolTurn -= 0.18;
        else if (right.home < left.home - 0.02) patrolTurn += 0.18;
      }
      return idleAction({
        turnDelta: patrolTurn + wallBias,
        speedFactor: 0.92,
        emitChannel: 'home',
        emitAmount: homeAmount * 0.5,
        shareEnergy,
        stateLabel: 'exploring',
      });
    }

    // Direct antennal touch with food
    if (center.hasFood) {
      return idleAction({
        turnDelta: wallBias,
        speedFactor: 1.05,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        stateLabel: 'following_food',
      });
    }
    if (left.hasFood && !right.hasFood) {
      return idleAction({
        turnDelta: -0.38,
        speedFactor: 1.0,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        stateLabel: 'following_food',
      });
    }
    if (right.hasFood && !left.hasFood) {
      return idleAction({
        turnDelta: 0.38,
        speedFactor: 1.0,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        stateLabel: 'following_food',
      });
    }

    // Follow FOOD pheromone trail
    const maxFoodPheromone = Math.max(left.food, center.food, right.food);
    if (maxFoodPheromone > internal.foodThreshold) {
      const turnDelta = this.steerAlongGradient(
        left.food,
        center.food,
        right.food,
        underfoot.food,
        internal.foodThreshold * 0.5,
        internal.wanderNoise * 0.55,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: turnDelta + wallBias,
        speedFactor: 1.04,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        stateLabel: 'following_food',
      });
    }

    // Follow DIG pheromone toward active tunnel face
    const maxDigPheromone = Math.max(left.dig, center.dig, right.dig);
    if (maxDigPheromone > internal.digThreshold * 0.12) {
      let turnDelta = this.steerAlongGradient(
        left.dig,
        center.dig,
        right.dig,
        underfoot.dig,
        0.008,
        internal.wanderNoise * 0.65,
        randomA,
        randomB,
      );
      if (left.isDirt && !right.isDirt && randomB < 0.45) turnDelta = -0.32;
      else if (right.isDirt && !left.isDirt && randomB < 0.45) turnDelta = 0.32;

      return idleAction({
        turnDelta: turnDelta + wallBias * 0.5,
        speedFactor: 0.95,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        stateLabel: 'digging',
      });
    }

    // Exploring: correlated random walk + outward dispersion near nest core
    let drift = (randomA - 0.5) * 2 * internal.wanderNoise;

    if (underfoot.isNest || underfoot.home > 0.72) {
      if (left.home < right.home - 0.02) drift -= 0.14;
      else if (right.home < left.home - 0.02) drift += 0.14;
    }

    if (internal.digThreshold < 0.45 && randomB < 0.14) {
      if (left.isDirt && !right.isDirt) drift = -0.34;
      else if (right.isDirt && !left.isDirt) drift = 0.34;
    }

    if (contact.touchedAnt && contact.otherCarryingFood) {
      drift += (randomB - 0.5) * 0.35;
    }

    return idleAction({
      turnDelta: drift + wallBias,
      speedFactor: 0.98,
      emitChannel: 'home',
      emitAmount: homeAmount,
      shareEnergy,
      stateLabel: 'exploring',
    });
  }

  private lateralWallBias(leftBlocked: boolean, rightBlocked: boolean): number {
    if (leftBlocked && !rightBlocked) return 0.28;
    if (rightBlocked && !leftBlocked) return -0.28;
    return 0;
  }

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
      return (randomA - 0.5) * 2 * Math.max(noise * 1.9, 0.34);
    }

    if (center >= left && center >= right && center >= underfoot * 0.92) {
      return jitter * 0.45;
    }

    const diff = right - left;
    const norm = Math.max(total, 0.001);
    const lateralSignal = diff / norm;

    if (Math.abs(lateralSignal) > 0.06) {
      const steer = Math.max(-0.42, Math.min(0.42, lateralSignal * 0.65));
      return steer + jitter * 0.4;
    }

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
