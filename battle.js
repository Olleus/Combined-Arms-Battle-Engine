"use strict";
/* Battle rules: a JavaScript translation of battle.py. No page or drawing code belongs here. */

const DEFENSE_FRONTAGE = 18; // Num units that can defend before weight falls by more than 1/2
const OFFENSE_FRONTAGE = 12; // Num units that can attack before weight falls by more than 1/2
const MIN_ENGAGEMENT = 0.1;
const MIN_MOMENTUM_TO_WITHDRAW = 0.5; // Need to win a phase by at least this much to allow free retreat
const DAMAGE_SCALE = 0.33; // Multiplier for how much damage is inflicted per round


// Functions that act like constants as a high-level change to balance

/** Smoothly maps [-inf, 0, inf] to [-1, 0, 1] */
function momentumSigmoid(arg) {
  // return 2 / (1 + Math.exp(-4 * arg)) - 1;
  return arg / Math.sqrt(0.25 + arg ** 2)
}

/** Close to 1 for arg < scale/2, drops to 0.5 at arg = scale, and decays as 1/arg^2 after that */
function unitContributionWeight(arg, scale) {
  return 1 / Math.sqrt(1 + 3 * (arg / scale) ** 4);
}

/** [0, 1] -> [0.5, 1] */
function unitStatScaling(arg) {
  return 0.5 * (1 + arg);
}

function sum(items, getValue) {
  return items.reduce((total, item) => total + getValue(item), 0);
}


/* ---------- DATA STRUCTURES ---------- */

/** Moved through sequentially during a battle, units behave differently in each and damage is handled differently */
class Phase {
  constructor(name, numRounds, lethality) {
    this.name = name;
    this.numRounds = numRounds; // Number of rounds spent in that phase
    this.lethality = lethality; // Determines how much morale damage is also inflicted as hp damage
  }
}

const Phases = Object.freeze({
  BOMBARDMENT: new Phase("BOMBARDMENT", 3, 0.3),
  SKIRMISH: new Phase("SKIRMISH", 4, 0.4),
  CONTACT: new Phase("CONTACT", 2, 0.8),
  PRESS: new Phase("PRESS", 6, 1.0),
  PURSUIT: new Phase("PURSUIT", 1, 8.0),
});


/** Effective map to store the offensive power per phase of a unit */
class PhaseArray {
  constructor(...phasePowers) {
    const phases = Object.values(Phases);
    if (phasePowers.length !== phases.length) {
      throw new Error("PhaseArray must match number of phases");
    }
    this.values = new Map(phases.map((phase, i) => [phase, phasePowers[i]]));
  }

  get(phase) {
    return this.values.get(phase);
  }

  fractional() {
    return this.scale(1 / Math.max(...this.values.values()));
  }

  scale(mult) {
    return new PhaseArray(...[...this.values.values()].map((x) => x * mult));
  }
}


/** Atomic element of an army */
class Unit {
  constructor(name, defense, offense) {
    this.name = name; // Unit Name
    this.defense = defense; // Constant defensive power
    this.offense = offense; // Offensive Power (varies per phase)
    this.engagement = this.offense.fractional(); // Fraction of max offense unit has in each phase

    this.morale = 1; // 1 at start of battle, 0 is routed
    this.hp = 1; // 1 is full strength, 0 is destroyed
  }

  get active() {
    return this.morale > 0 && this.hp > 0;
  }

  get alive() {
    return this.hp > 0;
  }

  effectiveOffense(phase) {
    return unitStatScaling(this.morale) * this.hp * this.offense.get(phase);
  }

  effectiveDefense() {
    return this.hp * this.defense;
  }

  /** Returns the morale loss beyond what the unit had left */
  takeDamage(moraleLoss, hpLoss) {
    const excess = Math.max(0, moraleLoss - this.morale);
    this.morale = Math.max(0, this.morale - moraleLoss);
    this.hp = Math.max(0, this.hp - hpLoss);
    return excess;
  }
}


/** Spawns individual units from a fixed template */
class UnitFactory {
  constructor(name, defense, offense) {
    this.name = name; // Base name shared by all instances of this factory
    this.defense = defense;
    this.offense = offense;
  }

  create(defBonus = 0, offBonus = 0) {
    return new Unit(this.name, this.defense * (1 + defBonus), this.offense.scale(1 + offBonus));
  }
}


/** Fractional bonuses to the defense and offense of a unit. An army's unitBonuses map a UnitFactory to one of these. */
class UnitBonus {
  constructor(defBonus = 0, offBonus = 0) {
    this.defBonus = defBonus;
    this.offBonus = offBonus;
  }
}

class ArmyBonus{
  constructor(phasesBonus = null, defBonus = 0) {
    this.phasesBonus = phasesBonus ?? new PhaseArray(...new Array(Object.keys(Phases).length).fill(0));
    this.defBonus = defBonus;
  }
}


/**
 * Terrain changes a battle's constants. Options: phaseDurations (a PhaseArray of extra rounds per phase),
 * momentum (added after every round), and frontage and damage (fractional changes).
 */
class Terrain {
  constructor(name, { phaseDurations = null, momentum = 0, frontage = 0, damage = 0 } = {}) {
    this.name = name;
    this.phaseDurations = phaseDurations ?? new PhaseArray(...new Array(Object.keys(Phases).length).fill(0));
    this.momentum = momentum;
    this.frontage = frontage;
    this.damage = damage;
  }
}


/* ---------- RULES FOR BATTLE ---------- */

/** Collection of units, with methods for handling their collective behaviour in battle */
class Army {
  /** unitBonuses is a Map from UnitFactory to UnitBonus, or null for no bonuses */
  constructor(name, unitBonuses, armyBonus, ...unitFactories) {
    // Constant attributes
    this.name = name;
    this.unitBonuses = unitBonuses ?? new Map();
    this.armyBonus = armyBonus ?? new ArmyBonus();
    this.makeAllUnits(unitFactories); // this.allUnits

    this.randomScale = 0; // Set by Battle()
  }

  makeAllUnits(unitFactories) {
    this.allUnits = unitFactories.map((factory) => {
      if (this.unitBonuses.has(factory)) {
        const bonus = this.unitBonuses.get(factory);
        return factory.create(bonus.defBonus, bonus.offBonus);
      }
      return factory.create();
    });
  }

  get phasesBonus() {
    return this.armyBonus.phasesBonus;
  }

  get defBonus() {
    return this.armyBonus.defBonus;
  }

  /** Average over all units */
  get morale() {
    return sum(this.allUnits, (unit) => unit.morale) / this.allUnits.length;
  }

  /** Average over all units */
  get hp() {
    return sum(this.allUnits, (unit) => unit.hp) / this.allUnits.length;
  }

  get active() {
    return this.allUnits.some((unit) => unit.active);
  }

  get alive() {
    return this.allUnits.some((unit) => unit.alive);
  }

  get unitsActive() {
    return this.allUnits.filter((unit) => unit.active);
  }

  get unitsAlive() {
    return this.allUnits.filter((unit) => unit.alive);
  }

  /** Goes over all units, but places active ones higher in the list */
  defense(frontage = DEFENSE_FRONTAGE) {
    const ordered = this.unitsAlive.sort(
      (a, b) => b.active - a.active || b.effectiveDefense() - a.effectiveDefense()
    );
    let defense = 0.0;
    ordered.forEach((unit, index) => {
      defense += unit.effectiveDefense() * unitContributionWeight(index, frontage);
    });
    return defense * (1 + this.defBonus);
  }

  /** Goes over all active units, sorting first by effective offense and then by engagement*/
  offenseAtPhase(phase, frontage = OFFENSE_FRONTAGE) {
    const ordered = this.unitsActive.sort(
      (a, b) =>
        b.effectiveOffense(phase) - a.effectiveOffense(phase) ||
        b.engagement.get(phase) - a.engagement.get(phase)
    );
    let offense = 0.0;
    ordered.forEach((unit, index) => {
      offense += unit.effectiveOffense(phase) * unitContributionWeight(index, frontage);
    });
    return offense * (1 + this.phasesBonus.get(phase)) * this.rollRandom();
  }

  distributeDamage(phase, damage) {
    if (phase.name === "PURSUIT") {
      for (const unit of this.unitsAlive) {
        const share = 1 / (1 + unit.engagement.get(phase));
        unit.takeDamage(damage * share, damage ** 2 * phase.lethality * share);
      }
      return;
    }

    const meanEngagement =
      sum(this.unitsActive, (unit) => unit.engagement.get(phase) + MIN_ENGAGEMENT) / this.allUnits.length;
    let excess = 0.0;
    for (const unit of this.unitsActive) {
      const share = (unit.engagement.get(phase) + MIN_ENGAGEMENT) / meanEngagement * this.rollRandom();
      excess += unit.takeDamage(damage * share, damage ** 2 * phase.lethality * share) / share;
    }

    // In case too much damage was distributed to too few units
    if (excess && this.unitsActive.length) {
      this.distributeDamage(phase, excess / this.allUnits.length);
    }
  }

  reset() {
    for (const unit of this.allUnits) {
      unit.morale = 1.0;
      unit.hp = 1.0;
    }
  }

  /** A random factor between 1 - randomScale and 1 + randomScale (always 1 when randomScale is 0) */
  rollRandom() {
    return 1 - this.randomScale + 2 * this.randomScale * Math.random();
  }
}


/** Handles two armies fighting each other through a sequence of phases */
class Battle {
  constructor(terrain, armyA, armyB, randomScale = 0) {
    this.terrain = terrain;
    this.armyA = armyA;
    this.armyB = armyB;
    this.momentum = 0.0;

    // Transfer randomness
    this.armyA.randomScale = randomScale;
    this.armyB.randomScale = randomScale;

    this.buildTerrainEffects(); // Replaces a bunch of constants with local attributes
  }

  /** Use these instead of the globals throughout */
  buildTerrainEffects() {
    this.phaseDurations = new PhaseArray(
      ...Object.values(Phases).map((phase) => phase.numRounds + this.terrain.phaseDurations.get(phase))
    );
    this.extraMomentum = this.terrain.momentum;
    this.defenseFrontage = DEFENSE_FRONTAGE * (1 + this.terrain.frontage);
    this.offenseFrontage = OFFENSE_FRONTAGE * (1 + this.terrain.frontage);
    this.damageScale = DAMAGE_SCALE * (1 + this.terrain.damage);
  }

  canRetreat(army) {
    if (army === this.armyA) return this.momentum >= MIN_MOMENTUM_TO_WITHDRAW;
    if (army === this.armyB) return -this.momentum >= MIN_MOMENTUM_TO_WITHDRAW;
    throw new Error("Army is not part of this battle");
  }

  // MAIN LOOP
  fight() {
    for (const phase of Object.values(Phases)) {
      const rounds = Math.trunc(this.phaseDurations.get(phase));
      for (let k = 0; k < rounds; k++) {
        if (!this.canArmiesFight(phase)) break;
        this.fightRound(phase, k);
      }
    }
    return this;
  }

  canArmiesFight(phase) {
    if (phase.name === "PURSUIT") {
      // Can pursue if both armies are alive and exactly one is still active
      if (this.armyA.active === this.armyB.active || !this.armyA.alive || !this.armyB.alive) return false;
    } else {
      // Can fight normally only if both armies are still active
      if (!this.armyA.active || !this.armyB.active) return false;
    }

    // Skip if neither side is going to do anything
    if (this.armyA.offenseAtPhase(phase) === 0 && this.armyB.offenseAtPhase(phase) === 0) return false;

    return true;
  }

  /** roundNum counts from 0 within the phase. The rules do not use it. */
  fightRound(phase, roundNum) {
    const aOnB = (1 + this.momentum / 2) *
      (this.armyA.offenseAtPhase(phase, this.offenseFrontage) / this.armyB.defense(this.defenseFrontage));
    const bOnA = (1 - this.momentum / 2) *
      (this.armyB.offenseAtPhase(phase, this.offenseFrontage) / this.armyA.defense(this.defenseFrontage));

    this.armyA.distributeDamage(phase, this.damageScale * bOnA);
    this.armyB.distributeDamage(phase, this.damageScale * aOnB);

    this.momentum = momentumSigmoid(aOnB - bOnA) + this.extraMomentum;
  }

  winner() {
    const a = this.armyA.active;
    const b = this.armyB.active;
    if (a && !b) return `Victory for ${this.armyA.name}!`;
    if (b && !a) return `Victory for ${this.armyB.name}!`;

    const leader = this.momentum >= 0 ? this.armyA : this.armyB;
    return `${a ? "Partial" : "Narrow"} Victory for ${leader.name}!`;
  }
}


// Lets Node.js load this file with require(); browsers skip this
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    DEFENSE_FRONTAGE, OFFENSE_FRONTAGE,
    MIN_ENGAGEMENT, MIN_MOMENTUM_TO_WITHDRAW, DAMAGE_SCALE,
    momentumSigmoid, unitContributionWeight, unitStatScaling,
    Phase, Phases, PhaseArray, Unit, UnitFactory, UnitBonus, Terrain, Army, Battle,
  };
}
