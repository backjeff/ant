import type { AntAction, AntBrain, AntBehaviorState, AntennaReading, SensorInput } from '../types.ts';

function idleAction(
  overrides: Partial<AntAction> & { stateLabel: AntBehaviorState },
): AntAction {
  return {
    turnDelta: 0,
    speedFactor: 0.95,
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
    ...overrides,
  };
}

/**
 * Pure biological reactive + finite-state + Braitenberg antenna brain (v0.10 — Messor barbarus).
 *
 * Imports ONLY `SensorInput` and `AntAction` types.
 * Zero access to world state, global coordinates, or chamber labels.
 * Emergent chamber allocation, physical seed-milling nutrition, trophallaxis,
 * Queen/larva feeding, and survival arise strictly from local cues.
 */
export class BiologicalBrain implements AntBrain {
  readonly name = 'Messor barbarus v0.10 (Sobrevivência Real)';

  decide(input: SensorInput): AntAction {
    const { antennae, underfoot, contact, internal, randomA, randomB } = input;
    const { left, center, right } = antennae;
    const isSoldier = internal.caste === 'soldier';

    const shareEnergy =
      contact.touchedAnt &&
      ((internal.energy > 0.56 && contact.otherEnergy < internal.energy - 0.14) ||
        (internal.hydration > 0.58 && contact.otherHydration < internal.hydration - 0.14));

    // 1. Direct local intruder detection (highest priority)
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

      const evadeTurn = left.hasIntruder
        ? 0.65
        : right.hasIntruder
          ? -0.65
          : randomB < 0.5
            ? -0.85
            : 0.85;

      return idleAction({
        turnDelta: evadeTurn,
        speedFactor: 1.25,
        attack: contact.touchedIntruder,
        emitChannel: 'alarm',
        emitAmount: 1.0,
        stateLabel: 'alarmed',
      });
    }

    // 2. Reflexive U-turn
    if (internal.uTurnTicks > 0) {
      const stateLabel: AntBehaviorState =
        internal.cargo === 'food'
          ? 'returning_home'
          : internal.cargo === 'egg' || internal.cargo === 'larva' || internal.cargo === 'pupa'
            ? 'moving_brood'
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
              : null,
        emitAmount:
          internal.cargo === 'food'
            ? 0.8
            : internal.cargo === 'dirt'
              ? 0.45
              : 0,
        stateLabel,
      });
    }

    const wallBias = this.lateralWallBias(left.blocked, right.blocked);

    // 3. ALARM pheromone response (soldiers rush uphill, workers evacuate downhill)
    const maxAlarm = Math.max(left.alarm, center.alarm, right.alarm, underfoot.alarm);
    if (isSoldier && maxAlarm > 0.03) {
      if (center.blocked || (left.blocked && right.blocked)) {
        const avoidTurn = !left.blocked && right.blocked
          ? -0.6
          : left.blocked && !right.blocked
            ? 0.6
            : randomA < 0.5
              ? -0.8
              : 0.8;
        return idleAction({ turnDelta: avoidTurn, speedFactor: 0.55, stateLabel: 'defending' });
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

    // 4. Excavate dirt directly ahead (workers only, empty-handed)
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
      if (!left.blocked && right.blocked) avoidTurn = -0.58;
      else if (left.blocked && !right.blocked) avoidTurn = 0.58;
      else avoidTurn = randomA < 0.5 ? -0.78 : 0.78;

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
          : internal.cargo === 'egg' || internal.cargo === 'larva' || internal.cargo === 'pupa'
            ? 'moving_brood'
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

    // 6. Carrying BROOD (egg / larva / pupa) -> sort into optimal microclimate chamber!
    if (internal.cargo === 'egg' || internal.cargo === 'larva' || internal.cargo === 'pupa') {
      const isPupa = internal.cargo === 'pupa';
      const inDark = underfoot.light < 0.34;
      const goodSpot = isPupa
        ? inDark &&
          underfoot.temperature >= 0.52 &&
          underfoot.humidity <= 0.62 &&
          underfoot.openNeighbors >= 3
        : inDark &&
          underfoot.humidity >= 0.54 &&
          underfoot.temperature <= 0.74 &&
          (underfoot.home > 0.25 || underfoot.isNest) &&
          underfoot.openNeighbors >= 3;

      const timeoutSpot =
        internal.stepsSinceDig > 180 && inDark && underfoot.openNeighbors >= 3;

      if (goodSpot || timeoutSpot) {
        return idleAction({
          speedFactor: 0.22,
          dropCargo: true,
          emitChannel: 'home',
          emitAmount: 0.45,
          triggerUTurn: true,
          stateLabel: 'moving_brood',
        });
      }

      // Steer uphill along species-specific brood microclimate comfort (strictly local antennae!)
      const scoreFn = isPupa ? this.pupaComfort : this.eggLarvaComfort;
      const turn = this.steerAlongGradient(
        scoreFn(left),
        scoreFn(center),
        scoreFn(right),
        isPupa
          ? this.pupaComfortValues(underfoot.humidity, underfoot.temperature, underfoot.light, underfoot.home)
          : this.eggLarvaComfortValues(underfoot.humidity, underfoot.temperature, underfoot.light, underfoot.home),
        0.01,
        internal.wanderNoise * 0.55,
        randomA,
        randomB,
      );

      return idleAction({
        turnDelta: turn + wallBias,
        speedFactor: 0.92,
        emitChannel: 'home',
        emitAmount: 0.25,
        stateLabel: 'moving_brood',
      });
    }

    // 7. Drinking water if thirsty (from Outworld water tube OR damp hydration-sponge condensation >= 70% RH!)
    if (internal.hydration < 0.88 && (underfoot.hasWater || underfoot.humidity >= 0.7)) {
      return idleAction({
        turnDelta: (randomA - 0.5) * 0.3,
        speedFactor: 0.14,
        drinkWater: true,
        shareEnergy,
        stateLabel: 'drinking',
      });
    }

    // 7b. Physical mouth-to-mouth feeding/hydrating of the Queen when right beside her!
    if (
      underfoot.hasHungryQueen &&
      (internal.cargo === 'food' || internal.energy > 0.36 || internal.hydration > 0.48)
    ) {
      return idleAction({
        turnDelta: (randomA - 0.5) * 0.3,
        speedFactor: 0.14,
        feedQueen: true,
        emitChannel: 'home',
        emitAmount: 0.28,
        stateLabel: 'nursing',
      });
    }

    // 7c. Physical seed milling ("ant bread") & eating at dry granaries, stocked nest store, or own carried seed if starving
    const mealThreshold = underfoot.isNest ? 0.58 : 0.78;
    const wantsGranaryMeal =
      internal.cargo === 'none' &&
      underfoot.hasStoredSeed &&
      (internal.energy < mealThreshold || (isSoldier && !underfoot.isNest && internal.energy < 0.88 && randomB < 0.3));
    const starvingOnOutworldFood =
      internal.cargo === 'none' && internal.energy < 0.34 && underfoot.hasFood;
    const starvingWithCarriedSeed = internal.cargo === 'food' && internal.energy < 0.32;

    if (wantsGranaryMeal || starvingOnOutworldFood || starvingWithCarriedSeed) {
      return idleAction({
        turnDelta: (randomA - 0.5) * 0.25,
        speedFactor: 0.12,
        eatFood: true,
        shareEnergy: true,
        stateLabel: 'eating',
      });
    }

    // 8. Nurse feeding hungry larvae underfoot (spends nurse's own real energy or carried food!)
    if (
      !isSoldier &&
      underfoot.hasHungryBrood &&
      (internal.energy > 0.3 || internal.cargo === 'food')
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

    // 9. Carrying FOOD / SEED -> deliver to nest OR store in a DRY DARK GRANARY chamber (Messor barbarus!)
    if (internal.cargo === 'food') {
      // Classic nest drop (for non-labyrinth presets with explicit Nest tiles)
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

      // Messor barbarus granary rule:
      // Store dry seeds ONLY inside SPACIOUS (chamberSpace >= 7), DEEPLY DARK (light < 0.12,
      // antennae < 0.18 — never in the lit entrance tube!), DRY (humidity < 0.44) chambers!
      // Stigmergy: strongly prefer dropping right onto an existing dry seed pile (`hasStoredSeed`).
      const maxAntLight = Math.max(left.light, center.light, right.light);
      const isDarkDryChamber =
        underfoot.light < 0.11 &&
        maxAntLight < 0.16 &&
        underfoot.humidity < 0.44 &&
        underfoot.openNeighbors === 4 &&
        underfoot.chamberSpace === 8 &&
        !underfoot.hasDebris;

      const onExistingGranary = isDarkDryChamber && underfoot.hasStoredSeed;
      const startNewGranary =
        isDarkDryChamber &&
        underfoot.home > 0.04 &&
        underfoot.home < 0.72 &&
        internal.stepsSinceFood > 32 &&
        randomB < 0.16;

      if (onExistingGranary || startNewGranary) {
        return idleAction({
          speedFactor: 0.22,
          storeSeed: true,
          emitChannel: 'food',
          emitAmount: 0.78,
          shareEnergy: true,
          exciteNeighbors: true,
          triggerUTurn: true,
          stateLabel: 'storing_seed',
        });
      }

      const emitAmount = this.foodDeposit(internal.stepsSinceFood);

      // Direct contact with nest or dry granary pile
      if (center.isNest) {
        return idleAction({ turnDelta: wallBias, speedFactor: 1.0, emitChannel: 'food', emitAmount, shareEnergy, exciteNeighbors: true, stateLabel: 'returning_home' });
      }
      if (left.isNest && !right.isNest) {
        return idleAction({ turnDelta: -0.36, speedFactor: 0.95, emitChannel: 'food', emitAmount, shareEnergy, exciteNeighbors: true, stateLabel: 'returning_home' });
      }
      if (right.isNest && !left.isNest) {
        return idleAction({ turnDelta: 0.36, speedFactor: 0.95, emitChannel: 'food', emitAmount, shareEnergy, exciteNeighbors: true, stateLabel: 'returning_home' });
      }

      if (underfoot.light < 0.35) {
        if (left.hasStoredSeed && left.humidity < 0.44 && !right.hasStoredSeed) {
          return idleAction({ turnDelta: -0.36 + wallBias, speedFactor: 0.95, emitChannel: 'food', emitAmount, exciteNeighbors: true, stateLabel: 'storing_seed' });
        }
        if (right.hasStoredSeed && right.humidity < 0.44 && !left.hasStoredSeed) {
          return idleAction({ turnDelta: 0.36 + wallBias, speedFactor: 0.95, emitChannel: 'food', emitAmount, exciteNeighbors: true, stateLabel: 'storing_seed' });
        }
      }

      // Steer along HOME pheromone back to nest; when in bright Outworld, also prefer darker shade
      // (entrance tube); once inside a too-wet dark chamber, drift toward drier dark granary ground.
      const maxHome = Math.max(left.home, center.home, right.home);
      let turn: number;
      if (underfoot.light > 0.55 && maxHome < 0.015) {
        // Out in bright Outworld with no HOME trail yet: seek darker shade (entrance) + any faint HOME
        const shadeScore = (a: AntennaReading): number =>
          a.blocked ? 0 : Math.max(0, underfoot.light - a.light) * 1.4 + a.home * 2.0;
        turn = this.steerAlongGradient(
          shadeScore(left),
          shadeScore(center),
          shadeScore(right),
          underfoot.home * 2.0,
          0.004,
          internal.wanderNoise * 0.65,
          randomA,
          randomB,
        );
      } else if (underfoot.light < 0.32 && underfoot.humidity > 0.48 && !underfoot.isNest) {
        // Inside a dark but overly humid chamber (>48% RH): move toward drier dark chamber for granary storage!
        const dryScore = (a: AntennaReading): number => {
          if (a.blocked || a.light > 0.38) return 0;
          return Math.max(0, 0.78 - a.humidity) + (a.hasStoredSeed ? 0.35 : 0);
        };
        turn = this.steerAlongGradient(
          dryScore(left),
          dryScore(center),
          dryScore(right),
          Math.max(0, 0.78 - underfoot.humidity),
          0.01,
          internal.wanderNoise * 0.55,
          randomA,
          randomB,
        );
      } else {
        // Pure, undiluted HOME pheromone gradient following
        turn = this.steerAlongGradient(
          left.home,
          center.home,
          right.home,
          underfoot.home,
          0.002,
          internal.wanderNoise * 0.6,
          randomA,
          randomB,
        );
      }

      return idleAction({
        turnDelta: turn + wallBias,
        speedFactor: 0.96,
        emitChannel: 'food',
        emitAmount,
        shareEnergy,
        exciteNeighbors: true,
        stateLabel: underfoot.light < 0.35 ? 'storing_seed' : 'returning_home',
      });
    }

    // 10. Carrying DIRT or DEBRIS (Necrophoresis / Husks / Excavated Earth)
    //     Carry away from dark/humid nest into BRIGHT, DRY, LOW-HOME corners (Midden / Outworld)!
    if (internal.cargo === 'dirt' || internal.cargo === 'debris') {
      const stateLabel: AntBehaviorState =
        internal.cargo === 'dirt' ? 'carrying_dirt' : 'cleaning';

      const farFromNest = !underfoot.isNest && underfoot.home < 0.22;
      const isDrySpot = underfoot.humidity <= 0.46;
      const inBrightOutworld = underfoot.light > 0.58 && isDrySpot && farFromNest;
      const onExistingDryMidden =
        underfoot.hasDebris && isDrySpot && farFromNest && internal.stepsSinceDig > 6;
      const inOpenClearing =
        underfoot.openNeighbors === 4 &&
        isDrySpot &&
        farFromNest &&
        internal.stepsSinceDig > 18;
      const tiredOfHauling =
        !underfoot.isNest &&
        underfoot.openNeighbors >= 3 &&
        underfoot.home < 0.32 &&
        internal.stepsSinceDig > 130;

      if (inBrightOutworld && (underfoot.hasDebris || internal.stepsSinceDig > 26)) {
        return idleAction({ speedFactor: 0.25, dropCargo: true, triggerUTurn: true, stateLabel });
      }
      if (onExistingDryMidden || inOpenClearing || tiredOfHauling) {
        return idleAction({ speedFactor: 0.25, dropCargo: true, triggerUTurn: true, stateLabel });
      }

      // Steer toward existing dry refuse pile to form a clean single cemetery/midden
      if (farFromNest && isDrySpot) {
        if (left.hasDebris && !right.hasDebris) {
          return idleAction({ turnDelta: -0.32 + wallBias, speedFactor: 0.92, stateLabel });
        }
        if (right.hasDebris && !left.hasDebris) {
          return idleAction({ turnDelta: 0.32 + wallBias, speedFactor: 0.92, stateLabel });
        }
      }

      // Steer uphill on relative (light + dryness) and downhill on (home + dig) ->
      // naturally exits dark humid nest into bright dry outworld without diluting legacy presets!
      const dumpScore = (a: AntennaReading): number =>
        a.blocked
          ? 0
          : Math.max(0, a.light - underfoot.light) * 1.6 +
            Math.max(0, underfoot.humidity - a.humidity) * 1.1 +
            Math.max(0, 1 - (a.home * 0.75 + a.dig * 0.65));
      const uDump = Math.max(0, 1 - (underfoot.home * 0.75 + underfoot.dig * 0.65));

      const haulTurn = this.steerAlongGradient(
        dumpScore(left),
        dumpScore(center),
        dumpScore(right),
        uDump,
        0.02,
        internal.wanderNoise * 0.75,
        randomA,
        randomB,
      );

      return idleAction({
        turnDelta: haulTurn + wallBias,
        speedFactor: 0.9,
        shareEnergy,
        stateLabel,
      });
    }

    // 11. Empty-handed: rescue damp seeds before they mold!
    if (
      !isSoldier &&
      underfoot.hasStoredSeed &&
      underfoot.humidity > 0.52 &&
      randomB < 0.65
    ) {
      return idleAction({
        speedFactor: 0.22,
        pickupStoredSeed: true,
        triggerUTurn: true,
        stateLabel: 'storing_seed',
      });
    }

    // 12. Empty-handed: relocate misplaced brood (egg/larva in dry/bright spot or pupa in cool/wet spot)
    if (!isSoldier && underfoot.hasMisplacedBrood && randomB < 0.5) {
      return idleAction({
        speedFactor: 0.22,
        pickupBrood: true,
        stateLabel: 'moving_brood',
      });
    }

    // 13. Empty-handed: pick up forageable food underfoot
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

    // 14. Clean stray debris/husks/corpses inside dark or humid nest chambers (Necrophoresis!)
    if (
      !isSoldier &&
      underfoot.hasDebris &&
      (underfoot.isNest ||
        underfoot.humidity > 0.48 ||
        underfoot.home > 0.38 ||
        (underfoot.light < 0.32 && underfoot.humidity < 0.44 && underfoot.home > 0.04)) &&
      randomB < 0.48
    ) {
      return idleAction({
        speedFactor: 0.25,
        pickupDebris: true,
        triggerUTurn: true,
        stateLabel: 'cleaning',
      });
    }

    // 15. Thirsty ant -> seek drinking water tube OR climb local humidity gradient toward the damp sponge!
    if (internal.hydration < 0.5) {
      if (center.hasWater) {
        return idleAction({ turnDelta: wallBias, speedFactor: 1.05, shareEnergy, stateLabel: 'drinking' });
      }
      if (left.hasWater && !right.hasWater) {
        return idleAction({ turnDelta: -0.38, speedFactor: 1.05, shareEnergy, stateLabel: 'drinking' });
      }
      if (right.hasWater && !left.hasWater) {
        return idleAction({ turnDelta: 0.38, speedFactor: 1.05, shareEnergy, stateLabel: 'drinking' });
      }
      const maxHum = Math.max(left.humidity, center.humidity, right.humidity);
      if (maxHum > 0.08 && underfoot.humidity < 0.7) {
        const humScore = (a: AntennaReading): number =>
          a.blocked ? 0 : a.humidity * 2.2 + (a.hasWater ? 2.5 : 0) + a.home * 0.4;
        const humTurn = this.steerAlongGradient(
          humScore(left),
          humScore(center),
          humScore(right),
          underfoot.humidity * 2.2 + underfoot.home * 0.4,
          0.01,
          internal.wanderNoise * 0.55,
          randomA,
          randomB,
        );
        return idleAction({
          turnDelta: humTurn + wallBias,
          speedFactor: 1.02,
          shareEnergy,
          stateLabel: 'drinking',
        });
      }
    }

    // 16. Nurse attraction to BROOD / hungry Queen pheromone
    const maxBrood = Math.max(left.brood, center.brood, right.brood);
    if (
      !isSoldier &&
      internal.energy > 0.34 &&
      (left.hasBrood || center.hasBrood || right.hasBrood || maxBrood > internal.broodThreshold * 0.2)
    ) {
      const nurseTurn = center.hasBrood
        ? 0
        : left.hasBrood && !right.hasBrood
          ? -0.34
          : right.hasBrood && !left.hasBrood
            ? 0.34
            : this.steerAlongGradient(
                left.brood,
                center.brood,
                right.brood,
                underfoot.brood,
                0.005,
                internal.wanderNoise * 0.55,
                randomA,
                randomB,
              );

      return idleAction({
        turnDelta: nurseTurn + wallBias,
        speedFactor: 0.88,
        emitChannel: 'home',
        emitAmount: 0.25,
        shareEnergy,
        stateLabel: 'nursing',
      });
    }

    const isHungry = internal.energy < 0.56;
    const isStarving = internal.energy < 0.34;
    const isThirsty = internal.hydration < 0.42;

    // 16b. Hungry ant (worker or Major): turn directly toward sensed stored granary seeds to eat/mill!
    if (isHungry || (isSoldier && internal.energy < 0.72)) {
      if (center.hasStoredSeed) {
        return idleAction({ turnDelta: wallBias, speedFactor: 1.0, shareEnergy, stateLabel: 'eating' });
      }
      if (left.hasStoredSeed && !right.hasStoredSeed) {
        return idleAction({ turnDelta: -0.38 + wallBias, speedFactor: 0.96, shareEnergy, stateLabel: 'eating' });
      }
      if (right.hasStoredSeed && !left.hasStoredSeed) {
        return idleAction({ turnDelta: 0.38 + wallBias, speedFactor: 0.96, shareEnergy, stateLabel: 'eating' });
      }
    }

    const homeAmount = this.homeDeposit(internal.stepsSinceNest);
    const maxFoodPheromone = Math.max(left.food, center.food, right.food);
    const isRecruited = internal.forageExcitement >= internal.recruitThreshold;
    const facingBrightOutworld =
      underfoot.light < 0.34 && (center.light > 0.36 || left.light > 0.42 || right.light > 0.42);
    const inCoveredNest = underfoot.light < 0.24 && !underfoot.isNest;
    const inLabyrinthNest = inCoveredNest && underfoot.humidity > 0.12;
    const inBrightOutworld = underfoot.light > 0.52;
    // Biological polyethism (Messor barbarus): ~34% of workers are dedicated interior nurses/millers
    // who stay inside the dark labyrinth shuttling calories from dry granaries to the Queen & larvae!
    const isInteriorNurse = !isSoldier && !internal.isScout && internal.broodThreshold < 0.44;
    // Famine or severe thirst naturally wakes reserve workers to seek food/water outside!
    const isActiveForager =
      internal.isScout || (!isInteriorNurse && isRecruited) || isStarving || isThirsty;

    // 16c. Hungry ant inside a humid chamber -> drift toward drier dark chambers (where granaries live!)
    if (isHungry && inLabyrinthNest && underfoot.humidity > 0.44) {
      const dryGranaryScore = (a: AntennaReading): number =>
        a.blocked || a.light > 0.36 ? 0 : Math.max(0, 0.85 - a.humidity) + (a.hasStoredSeed ? 1.4 : 0);
      const dryTurn = this.steerAlongGradient(
        dryGranaryScore(left),
        dryGranaryScore(center),
        dryGranaryScore(right),
        Math.max(0, 0.85 - underfoot.humidity),
        0.01,
        internal.wanderNoise * 0.55,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: dryTurn + wallBias,
        speedFactor: 0.98,
        emitChannel: 'home',
        emitAmount: homeAmount * 0.35,
        shareEnergy,
        stateLabel: 'eating',
      });
    }

    // 16d. Well-fed nurse/miller leaving a dry granary -> carry calories uphill along HOME + BROOD to feed Queen & larvae!
    if (
      inLabyrinthNest &&
      internal.energy > 0.72 &&
      underfoot.humidity < 0.52 &&
      (underfoot.hasStoredSeed || (isInteriorNurse && maxBrood > 0.015))
    ) {
      const returnCore = (a: AntennaReading): number =>
        a.blocked || a.light > 0.36 ? 0 : a.home * 1.4 + a.brood * 2.4 + a.humidity * 0.8;
      const coreTurn = this.steerAlongGradient(
        returnCore(left),
        returnCore(center),
        returnCore(right),
        underfoot.home * 1.4 + underfoot.brood * 2.4 + underfoot.humidity * 0.8,
        0.01,
        internal.wanderNoise * 0.55,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: coreTurn + wallBias,
        speedFactor: 0.96,
        emitChannel: 'home',
        emitAmount: homeAmount * 0.35,
        shareEnergy,
        stateLabel: 'nursing',
      });
    }

    // 16e. Interior nurses do not get pulled out into the sunlit Outworld unless starving
    if (isInteriorNurse && !isStarving && !isThirsty && facingBrightOutworld) {
      const backTurn =
        left.light < right.light - 0.05
          ? -0.55
          : right.light < left.light - 0.05
            ? 0.55
            : randomB < 0.5
              ? -0.65
              : 0.65;
      return idleAction({
        turnDelta: backTurn,
        speedFactor: 0.45,
        shareEnergy,
        stateLabel: 'nursing',
      });
    }

    // Soldiers / Majors: guard dark nest & mill seeds in dry granaries (avoid sunlit Outworld unless alarmed/thirsty)
    if (isSoldier) {
      if (facingBrightOutworld && !isThirsty && !isStarving) {
        return idleAction({
          turnDelta: randomB < 0.5 ? -0.55 : 0.55,
          speedFactor: 0.12,
          emitChannel: 'home',
          emitAmount: homeAmount * 0.4,
          shareEnergy,
          stateLabel: 'resting',
        });
      }
      if (!isHungry && !isThirsty && inCoveredNest && underfoot.openNeighbors >= 3 && randomB < 0.66) {
        return idleAction({
          turnDelta: (randomA - 0.5) * 0.22,
          speedFactor: 0.06,
          shareEnergy,
          stateLabel: 'resting',
        });
      }
      let patrolTurn = (randomA - 0.5) * 2 * internal.wanderNoise * 0.9;
      if (
        (inBrightOutworld && !isThirsty && !isStarving) ||
        (underfoot.home < 0.04 && Math.max(left.home, center.home, right.home) > 0.01)
      ) {
        patrolTurn = this.steerAlongGradient(
          left.home + (inBrightOutworld ? Math.max(0, underfoot.light - left.light) : 0),
          center.home + (inBrightOutworld ? Math.max(0, underfoot.light - center.light) : 0),
          right.home + (inBrightOutworld ? Math.max(0, underfoot.light - right.light) : 0),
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
        speedFactor: 0.88,
        emitChannel: 'home',
        emitAmount: homeAmount * 0.45,
        shareEnergy,
        stateLabel: 'exploring',
      });
    }

    // Direct antennal touch with food
    if (center.hasFood) {
      return idleAction({ turnDelta: wallBias, speedFactor: 1.08, emitChannel: 'home', emitAmount: homeAmount, shareEnergy, stateLabel: 'following_food' });
    }
    if (left.hasFood && !right.hasFood) {
      return idleAction({ turnDelta: -0.38, speedFactor: 1.04, emitChannel: 'home', emitAmount: homeAmount, shareEnergy, stateLabel: 'following_food' });
    }
    if (right.hasFood && !left.hasFood) {
      return idleAction({ turnDelta: 0.38, speedFactor: 1.04, emitChannel: 'home', emitAmount: homeAmount, shareEnergy, stateLabel: 'following_food' });
    }

    // Follow FOOD pheromone trail (wakes foragers when a scout brings back a trail; interior nurses stay inside unless starving!)
    if (maxFoodPheromone > internal.foodThreshold && (!isInteriorNurse || !inLabyrinthNest || isStarving)) {
      const turnDelta = this.steerAlongGradient(
        left.food,
        center.food,
        right.food,
        underfoot.food,
        internal.foodThreshold * 0.5,
        internal.wanderNoise * 0.52,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: turnDelta + wallBias,
        speedFactor: 1.08,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        exciteNeighbors: isRecruited && underfoot.light < 0.35,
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

    // --- Biological Foraging Economy (Charbonneau & Dornhaus + Deborah Gordon) ---
    // 1. Vestibule Gate: well-fed un-recruited reserve workers wait calmly in the dark vestibule
    //    instead of wasting water/energy wandering randomly into the bright dry Outworld!
    if (!isActiveForager && !isHungry && facingBrightOutworld) {
      const awayTurn =
        left.light < right.light - 0.05
          ? -0.45
          : right.light < left.light - 0.05
            ? 0.45
            : randomB < 0.5
              ? -0.6
              : 0.6;
      return idleAction({
        turnDelta: awayTurn,
        speedFactor: 0.08,
        shareEnergy,
        stateLabel: 'resting',
      });
    }

    // 2. Inactive Nest Reserve: well-fed workers rest calmly inside dark chambers (low basal metabolism)
    //    until recruited by antennal encounters, a scout's FOOD trail, or hunger/thirst.
    if (!isActiveForager && !isHungry && inCoveredNest && underfoot.openNeighbors >= 3) {
      const gentleShuffle = randomB < 0.12;
      return idleAction({
        turnDelta: (randomA - 0.5) * (gentleShuffle ? 0.55 : 0.16),
        speedFactor: gentleShuffle ? 0.38 : 0.03,
        shareEnergy,
        stateLabel: 'resting',
      });
    }

    // 3. Un-recruited well-fed worker left out in bright Outworld after food runs out -> return inside to rest!
    if (!isActiveForager && inBrightOutworld) {
      const returnTurn = this.steerAlongGradient(
        left.home * 1.4 + Math.max(0, underfoot.light - left.light) * 1.6,
        center.home * 1.4 + Math.max(0, underfoot.light - center.light) * 1.6,
        right.home * 1.4 + Math.max(0, underfoot.light - right.light) * 1.6,
        underfoot.home * 1.4,
        0.005,
        internal.wanderNoise * 0.55,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: returnTurn + wallBias,
        speedFactor: 0.92,
        emitChannel: 'home',
        emitAmount: homeAmount * 0.4,
        shareEnergy,
        stateLabel: 'exploring',
      });
    }

    // 4. Smart Scout & Recruited Forager Exploration:
    //    - Inside dark nest: recruited workers head smoothly toward the bright entrance / FOOD trail.
    //    - Outside in bright Outworld: scouts use Lévy-like straighter sweeps + wall-following thigmotaxis!
    if (isActiveForager && inCoveredNest && isRecruited) {
      // Recruited worker waking inside the nest: move outward along lower HOME / brighter exit
      const exitScore = (a: AntennaReading): number =>
        a.blocked ? 0 : a.light * 1.4 + a.food * 2.5 + (1 - a.home) * 0.35;
      const exitTurn = this.steerAlongGradient(
        exitScore(left),
        exitScore(center),
        exitScore(right),
        underfoot.light * 1.4 + underfoot.food * 2.5 + (1 - underfoot.home) * 0.35,
        0.01,
        internal.wanderNoise * 0.55,
        randomA,
        randomB,
      );
      return idleAction({
        turnDelta: exitTurn + wallBias,
        speedFactor: 1.05,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        exciteNeighbors: internal.forageExcitement > internal.recruitThreshold + 0.14,
        stateLabel: 'exploring',
      });
    }

    if (inBrightOutworld) {
      // Smart Scout search: straighter Lévy-like trajectories + thigmotaxis (hugging walls/corners)
      let scoutTurn: number;
      if (left.blocked && !right.blocked) {
        // Wall on left: follow wall smoothly (thigmotaxis) with slight chance to peel off
        scoutTurn = randomB < 0.08 ? 0.32 : 0.05 + (randomA - 0.5) * 0.12;
      } else if (right.blocked && !left.blocked) {
        scoutTurn = randomB < 0.08 ? -0.32 : -0.05 + (randomA - 0.5) * 0.12;
      } else if (randomB < 0.045) {
        // Occasional wider reorientation turn (Lévy search jump)
        scoutTurn = (randomA - 0.5) * 1.25;
      } else {
        // Long straight sweep covering large area quickly with very few scouts
        scoutTurn = (randomA - 0.5) * 0.16;
      }

      return idleAction({
        turnDelta: scoutTurn,
        speedFactor: 1.08,
        emitChannel: 'home',
        emitAmount: homeAmount,
        shareEnergy,
        stateLabel: 'exploring',
      });
    }

    // Classic exploring (legacy presets & scouts navigating dark corridors)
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

  private eggLarvaComfort = (a: AntennaReading): number =>
    a.blocked ? 0 : this.eggLarvaComfortValues(a.humidity, a.temperature, a.light, a.home);

  private eggLarvaComfortValues(h: number, t: number, l: number, home: number): number {
    // Messor barbarus eggs & larvae: dark, humid (65-85% RH), mild temp (24-27°C)
    const humScore = Math.max(0, 1 - Math.abs(h - 0.76) * 1.4);
    const tempScore = Math.max(0, 1 - Math.abs(t - 0.45) * 1.5);
    const darkScore = 1 - l;
    return humScore * 1.2 + darkScore * 0.9 + tempScore * 0.45 + home * 0.55;
  }

  private pupaComfort = (a: AntennaReading): number =>
    a.blocked ? 0 : this.pupaComfortValues(a.humidity, a.temperature, a.light, a.home);

  private pupaComfortValues(h: number, t: number, l: number, home: number): number {
    // Pupae / cocoons: dark, warm (28-31°C -> t ~ 0.78), moderately dry (35-52% RH -> h ~ 0.42)
    const tempScore = Math.max(0, 1 - Math.abs(t - 0.78) * 1.35);
    const humScore = Math.max(0, 1 - Math.abs(h - 0.42) * 1.4);
    const darkScore = 1 - l;
    return tempScore * 1.3 + darkScore * 0.85 + humScore * 0.65 + home * 0.25;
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
    if (stepsSinceNest > 380) return 0;
    return Math.max(0.008, 0.64 * Math.exp(-stepsSinceNest / 130));
  }

  private foodDeposit(stepsSinceFood: number): number {
    if (stepsSinceFood > 380) return 0;
    return Math.max(0.03, 0.85 * Math.exp(-stepsSinceFood / 195));
  }
}
