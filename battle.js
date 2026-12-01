"use strict";
/* Battle rules: a JavaScript translation of battle.py. No page or drawing code belongs here. */

const DEFENSE_ENGAGEMENT_SCALE = 18; // Num units that can defend before weight falls by more than 1/2
const OFFENSE_ENGAGEMENT_SCALE = 12; // Num units that can attack before weight falls by more than 1/2
const MIN_ENGAGEMENT = 0.1;
const MIN_MOMENTUM_TO_WITHDRAW = 0.5; // Need to win a phase by at least this much to allow free retreat
const DAMAGE_SCALE = 0.33; // Multiplier for how much damage is inflicted per round


// Functions that act like constants as a high-level change to balance

/** Smoothly maps [-inf, 0, inf] to [-1, 0, 1] */
function momentumSigmoid(arg) {
  return 2 / (1 + Math.exp(-4 * arg)) - 1;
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
  BOMBARDMENT: new Phase("BOMBARDMENT", 3, 0.5),
  SKIRMISH: new Phase("SKIRMISH", 4, 0.4),
  CONTACT: new Phase("CONTACT", 2, 1.0),
  PRESS: new Phase("PRESS", 6, 1.5),
  PURSUIT: new Phase("PURSUIT", 1, 3.0),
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

  scale() {
    const powers = [...this.values.values()];
    const maximum = Math.max(...powers);
    return new PhaseArray(...powers.map((x) => x / maximum));
  }
}


/** Atomic element of an army */
class Unit {
  constructor(name, defense, offense) {
    this.name = name; // Unit Name
    this.defense = defense; // Constant defensive power
    this.offense = offense; // Offensive Power (varies per phase)
    this.engagement = this.offense.scale(); // Fraction of max offense unit has in each phase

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
    return unitStatScaling(this.morale) * this.offense.get(phase);
  }

  effectiveDefense() {
    return unitStatScaling(this.hp) * this.defense;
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

  create() {
    return new Unit(this.name, this.defense, this.offense);
  }
}


/** Container for multiple units fighting on the same side */
class Army {
  constructor(name, ...unitFactories) {
    // Constant attributes
    this.name = name;
    this.allUnits = unitFactories.map((factory) => factory.create());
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
  defense() {
    const ordered = this.unitsAlive.sort(
      (a, b) => b.active - a.active || b.effectiveDefense() - a.effectiveDefense()
    );
    let defense = 0.0;
    ordered.forEach((unit, index) => {
      defense += unit.effectiveDefense() * unitContributionWeight(index, DEFENSE_ENGAGEMENT_SCALE);
    });
    return defense;
  }

  offenseAtPhase(phase) {
    const ordered = this.unitsActive.sort(
      (a, b) =>
        b.engagement.get(phase) - a.engagement.get(phase) ||
        b.effectiveOffense(phase) - a.effectiveOffense(phase)
    );
    let offense = 0.0;
    ordered.forEach((unit, index) => {
      offense += unit.effectiveOffense(phase) * unitContributionWeight(index, OFFENSE_ENGAGEMENT_SCALE);
    });
    return offense;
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
      const share = (unit.engagement.get(phase) + MIN_ENGAGEMENT) / meanEngagement;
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
}


/* ---------- RULES FOR BATTLE ---------- */

/** Handles two armies fighting each other through a sequence of phases */
class Battle {
  constructor(armyA, armyB) {
    this.armyA = armyA;
    this.armyB = armyB;
    this.momentum = 0.0;
  }

  canRetreat(army) {
    if (army === this.armyA) return this.momentum >= MIN_MOMENTUM_TO_WITHDRAW;
    if (army === this.armyB) return -this.momentum >= MIN_MOMENTUM_TO_WITHDRAW;
    throw new Error("Army is not part of this battle");
  }

  fight() {
    for (const phase of Object.values(Phases)) {
      for (let k = 0; k < phase.numRounds; k++) {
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
    const aOnB = (1 + this.momentum / 2) * (this.armyA.offenseAtPhase(phase) / this.armyB.defense());
    const bOnA = (1 - this.momentum / 2) * (this.armyB.offenseAtPhase(phase) / this.armyA.defense());

    this.armyA.distributeDamage(phase, DAMAGE_SCALE * bOnA);
    this.armyB.distributeDamage(phase, DAMAGE_SCALE * aOnB);
    this.momentum = momentumSigmoid(aOnB - bOnA);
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
    DEFENSE_ENGAGEMENT_SCALE, OFFENSE_ENGAGEMENT_SCALE,
    MIN_ENGAGEMENT, MIN_MOMENTUM_TO_WITHDRAW, DAMAGE_SCALE,
    momentumSigmoid, unitContributionWeight, unitStatScaling,
    Phase, Phases, PhaseArray, Unit, UnitFactory, Army, Battle,
  };
}
