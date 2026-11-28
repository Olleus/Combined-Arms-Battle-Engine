"use strict";
/* Battle rules: a JavaScript translation of battle.py. No page or drawing code belongs here. */

const FRONTAGE = 15; // Total potency of units contributing to offence, number of units contributing to defense
const MIN_ENGAGEMENT = 0.1; // Flat additional weight for damage share
const MIN_MOMENTUM_TO_WITHDRAW = 0.2; // Need to win a phase by at least this much to allow free retreat
const DAMAGE_SCALE = 0.5; // Multiplier for how much damage is inflicted per round


// Functions that act like constants as a high-level change to balance

/** Smoothly maps [-inf, 0, inf] to [-1, 0, 1] */
function momentumSigmoid(arg) {
  return 2 / (1 + Math.exp(-4 * arg)) - 1;
}

/** [0, 1] -> [0.5, 1] */
function moraleOffenseScaling(arg) {
  return 0.5 * (1 + arg);
}

/** Log here is natural log */
function subLinDamage(arg) {
  return Math.log(1 + arg);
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
  BOMBARDMENT: new Phase("BOMBARDMENT", 2, 0.1),
  SKIRMISH: new Phase("SKIRMISH", 3, 0.2),
  CONTACT: new Phase("CONTACT", 2, 0.5),
  PRESS: new Phase("PRESS", 5, 1.0),
  PURSUIT: new Phase("PURSUIT", 1, 2.0),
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
    this.potency = offense.scale(); // Fraction of max offense unit has in each phase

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
    return moraleOffenseScaling(this.morale) * this.offense.get(phase);
  }

  takeDamage(moraleLoss, hpLoss) {
    this.morale = Math.max(0, this.morale - moraleLoss);
    this.hp = Math.max(0, this.hp - hpLoss);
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

    // Varies during a fight
    this.momentum = 0.0;
    this.unitsEngagement = new Map(); // Unit -> engagement value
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

  get canRetreat() {
    return this.momentum >= MIN_MOMENTUM_TO_WITHDRAW;
  }

  setUnitsEngaged(phase) {
    this.unitsEngagement.clear();

    // Descending by potency, effective offense, morale, then hp
    const ordered = this.unitsActive.sort(
      (a, b) =>
        b.potency.get(phase) - a.potency.get(phase) ||
        b.effectiveOffense(phase) - a.effectiveOffense(phase) ||
        b.morale - a.morale ||
        b.hp - a.hp
    );

    let frontage = 0.0;
    for (const unit of ordered) {
      frontage += unit.potency.get(phase);
      if (frontage > FRONTAGE) break;
      this.unitsEngagement.set(unit, unit.potency.get(phase) + MIN_ENGAGEMENT);
    }
  }

  unitEngagedValue(unit) {
    return this.unitsEngagement.get(unit) ?? MIN_ENGAGEMENT;
  }

  offenseAtPhase(phase) {
    const momentumFactor = 1 + this.momentum / 2;
    return sum([...this.unitsEngagement.keys()], (unit) => momentumFactor * unit.effectiveOffense(phase));
  }

  defenseAtPhase(phase) {
    // All active units, whether or not engaged, contribute fully to defence (in pursuit, all *alive* units do)
    const units = phase.name === "PURSUIT" ? this.unitsAlive : this.unitsActive;
    const totalDefense = sum(units, (unit) => unit.defense);

    // If army is over frontage, scale down to using the average defense
    if (units.length <= FRONTAGE) return totalDefense;
    return FRONTAGE * (totalDefense / units.length);
  }

  distributeDamage(phase, damage) {
    const targets = phase.name === "PURSUIT" ? this.unitsAlive : this.unitsActive;
    const total = sum(targets, (unit) => this.unitEngagedValue(unit));

    if (total === 0) return;

    for (const unit of targets) {
      const share = (this.unitEngagedValue(unit) * targets.length) / total;
      unit.takeDamage(damage * share, damage ** 2 * phase.lethality * share);
    }
  }

  reset() {
    this.battleCleanUp();
    for (const unit of this.allUnits) {
      unit.morale = 1.0;
      unit.hp = 1.0;
    }
  }

  battleCleanUp() {
    this.momentum = 0.0;
    this.unitsEngagement.clear();
  }
}


/* ---------- RULES FOR BATTLE ---------- */

/** Handles two armies fighting each other through a sequence of phases */
class Battle {
  constructor(armyA, armyB) {
    this.armyA = armyA;
    this.armyB = armyB;
  }

  setMomentum(balance) {
    const momentum = momentumSigmoid(balance);
    this.armyA.momentum = momentum;
    this.armyB.momentum = -momentum;
  }

  fight() {
    this.armyA.battleCleanUp();
    this.armyB.battleCleanUp();

    this.fightPhases();

    this.armyA.battleCleanUp();
    this.armyB.battleCleanUp();
    return this;
  }

  fightPhases() {
    for (const phase of Object.values(Phases)) {
      for (let k = 0; k < phase.numRounds; k++) {
        this.armyA.setUnitsEngaged(phase);
        this.armyB.setUnitsEngaged(phase);

        if (!this.canArmiesFight(phase)) break;
        this.fightRound(phase, k);
      }
    }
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
    const aOnB = subLinDamage(this.armyA.offenseAtPhase(phase) / this.armyB.defenseAtPhase(phase));
    const bOnA = subLinDamage(this.armyB.offenseAtPhase(phase) / this.armyA.defenseAtPhase(phase));

    this.armyA.distributeDamage(phase, DAMAGE_SCALE * bOnA);
    this.armyB.distributeDamage(phase, DAMAGE_SCALE * aOnB);
    this.setMomentum(aOnB - bOnA);
  }
}


// Lets Node.js load this file with require(); browsers skip this
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    FRONTAGE, MIN_ENGAGEMENT, MIN_MOMENTUM_TO_WITHDRAW, DAMAGE_SCALE,
    momentumSigmoid, moraleOffenseScaling, subLinDamage,
    Phase, Phases, PhaseArray, Unit, UnitFactory, Army, Battle,
  };
}
