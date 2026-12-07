import { ELARIA } from "../config.mjs";

/**
 * Status effects (Phase 1).
 *
 * Every status is a Foundry Active Effect on the actor. Its Elaria details live in flags.elaria.status (see
 * status.mjs), and what it changes is written as Active Effect changes on the actor's effect-only modifier slots,
 * system.fx.* (set to 0 in prepareBaseData and added to the totals in prepareDerivedData, never saved).
 *
 * MECHANICAL holds the statuses from the rules. `auto` says how far each is automated:
 *   "yes"      what it does is applied (modifiers, stacks, decay, duration)
 *   "partial"  some of it is applied; `pending` says what isn't yet
 *   "reminder" nothing to apply: its rules are shown (on the Status tab, token and turn notes)
 *   "no"       not automated yet: it can still be added, with its stacks and duration tracked
 */

/** "Unless specified otherwise …" (shown in the picker). */
export const RESIST_RULE = "Unless specified otherwise, all status effects and DOTs can be resisted with Steadfast "
  + "(physical) or Wisdom (magical) against the attacker's skill mod + 10.";

/**
 * @typedef {object} StatusDef
 * @property {string} core            Foundry status whose icon it borrows (so the image always exists)
 * @property {string} kind            "dot" | "hot" | "status"
 * @property {string} auto            "yes" | "partial" | "reminder" | "no"
 * @property {object|null} stacks     { max (0 = no limit), label: "stack" | "tier" | "stage" } or null (doesn't stack)
 * @property {number} [decay]         Stacks lost at the end of each of the unit's turns
 * @property {object} duration        Default duration (see DURATION_MODES)
 * @property {function} [changes]     (stacks) => [[fxKey, value], …]
 * @property {string} rules           The rules text
 * @property {string} [pending]       What isn't automated yet
 * @property {string} [turnNote]      Reminder posted at the start of the unit's turn
 * @property {string} [amount]        Toxins: default damage each turn (a formula, changeable per status)
 */
export const MECHANICAL = {
  bleed: {
    core: "bleeding", kind: "dot", auto: "yes", stacks: { max: 5, label: "stack" }, duration: { mode: "permanent" },
    rules: "Stacks to a maximum of 5, deals 1d6 physical blunt damage for every stack of bleed. If a stack of bleed is "
      + "applied when the target has 5 stacks a stack of Rupture is applied instead and bleed stacks are reduced to 0. "
      + "All stacks cured by healing hp damage, Cure or High Cure."
  },
  rupture: {
    core: "degen", kind: "dot", auto: "yes", stacks: null, duration: { mode: "permanent" },
    rules: "Deals 4d6 true damage instantly to the target and then is removed."
  },
  burn: {
    core: "burning", kind: "dot", auto: "yes", stacks: { max: 3, label: "stack" }, duration: { mode: "permanent" },
    rules: "Stacks to a maximum of 3, deals 1d6 fire damage for every stack of burn. If a stack of burn is applied when "
      + "the target has 3 stacks a stack of Scorch is applied instead and burn stacks are reduced to 0. All stacks cured "
      + "by Cure or High Cure. Burn and Chill cannot co-exist on a single entity, applying one simply removes the other "
      + "instead of applying the first."
  },
  scorch: {
    core: "fireShield", kind: "status", auto: "partial", stacks: { max: 0, label: "stack" }, duration: { mode: "permanent" },
    rules: "Take +1d6 fire damage from any source, DOT or Direct, that deals fire damage. All stacks cured by High Cure. "
      + "Can co-exist with Chill and Frozen.",
    pending: "Burn's damage each turn gets +1d6 per Scorch stack; direct fire damage doesn't yet."
  },
  chill: {
    core: "coldShield", kind: "status", auto: "yes", stacks: { max: 3, label: "stack" }, decay: 1,
    duration: { mode: "permanent" },
    changes: n => [["sub.mv", -2 * n]],
    rules: "Stacks to a maximum of 3, Lowers base movement by 2 per stack to the min of 0. Decays by 1 at the end of "
      + "every turn. If Chill is applied when the target has 3 stacks Frozen is applied instead and chill stacks are "
      + "reduced to 0. All stacks cured by Cure or High Cure. Burn and Chill cannot co-exist on a single entity, "
      + "applying one simply removes the other instead of applying the first.",
  },
  frozen: {
    core: "frozen", kind: "status", auto: "reminder", stacks: null, duration: { mode: "turns", value: 1, tick: "end" },
    rules: "Skip your next turn and you cannot use reactions, You are immune to Chill and take half Damage. Can be "
      + "removed by High Cure, or by applying a stack of burn turning the frozen into 3 chill. Is removed after skipping "
      + "1 turn. If the target takes dmg equal to 50% of their max hp before their turn is skipped they immediately "
      + "break out of the frozen state.",
    pending: "Becoming Frozen (Chill past 3), Chill immunity and Burn thawing it are automated. Skipping the turn, no "
      + "reactions, half damage and breaking out at 50% max HP aren't yet.",
    turnNote: "Frozen: skip this turn, no reactions."
  },
  poison: {
    core: "poison", kind: "dot", auto: "yes", stacks: { max: 0, label: "stack" }, duration: { mode: "permanent" },
    rules: "Stacks infinitely, deals 1d6 toxic damage per stack. Cannot bring a target below 1 hp. All stacks cured by "
      + "Cure or High Cure. Lasts 1 hour or until you hit 0 hp."
  },
  toxins: {
    core: "corrode", kind: "dot", auto: "yes", amount: "1d6", stacks: null, duration: { mode: "permanent" },
    rules: "Does not stack, deals a specified amount of toxic damage. Cured by antidotes. Lasts 1 hour or until you "
      + "hit 0 hp."
  },
  regen: {
    core: "regen", kind: "hot", auto: "yes", stacks: { max: 0, label: "stack" }, duration: { mode: "turns", value: 3, tick: "end" },
    rules: "Restore 1d6 hp per stack. Lasts for a set amount of turns specified by the skill that applied it."
  },
  blinded: {
    core: "blind", kind: "status", auto: "partial", stacks: null, duration: { mode: "permanent" },
    changes: () => [["stats.awa", -1]],
    rules: "Lowers awareness by 1, Forces the victim to pass a awareness check before they make any action that would "
      + "require sight, or awareness of the situation. If they fail the check they lose the AP, Bonus Action, Reaction "
      + "AP or Free Action they would of used to perform the action however the action is not performed. The DC of the "
      + "check is based on how difficult the GM believes the action would be to do without sight.",
    pending: "The awareness checks before acting are up to the GM.",
    turnNote: "Blinded: actions that need sight take an Awareness check first."
  },
  drunk: {
    core: "downgrade", kind: "status", auto: "yes", stacks: { max: 4, label: "stage" }, duration: { mode: "permanent" },
    changes: n => ({
      1: [["stats.fin", -1]],
      2: [["stats.fin", -1], ["stats.spc", -1]],
      3: [["stats.fin", -2], ["stats.spc", -1], ["stats.dem", 1]],
      4: [["stats.fin", -3], ["stats.spc", -1], ["stats.dem", 2]]
    })[Math.clamp(n, 1, 4)],
    rules: "Stage 1: −1 Fin. Stage 2: −1 Fin, −1 Speech. Stage 3: −2 Fin, −1 Speech, +1 Demeanor. "
      + "Stage 4: −3 Fin, −1 Speech, +2 Demeanor."
  },
  immobilized: {
    core: "paralysis", kind: "status", auto: "partial", stacks: null, duration: { mode: "permanent" },
    changes: () => [["flags.immobilized", 1]],
    rules: "You cannot make any move action or any movement that occurs within the activation of a skill or passive. "
      + "You also cannot use any attacks that require the use of your legs. Attacks against you have a plus 1 to hit. "
      + "Skills with the teleport tag or that grant immunity to physical still work unless the skill that applied "
      + "immobilize specifies otherwise.",
    pending: "Movement drops to 0; the +1 to hit against you and which attacks are allowed are reminders.",
    turnNote: "Immobilized: no movement; attacks against you have +1 to hit."
  },
  restrained: {
    core: "restrain", kind: "status", auto: "reminder", stacks: null, duration: { mode: "permanent" },
    rules: "You cannot make any actions that require the use of your arms. Attacks against you have a plus 1 to hit. "
      + "Skills that allow you to become immune to physical dmg or have the teleport tag will immediately end the "
      + "effect unless the skill that applied restrained specifies otherwise.",
    turnNote: "Restrained: no actions that need your arms; attacks against you have +1 to hit."
  },
  silenced: {
    core: "silence", kind: "status", auto: "partial", stacks: null, duration: { mode: "permanent" },
    rules: "You cannot use any skills that require mana. You cannot speak or make any noise with your mouth or body.",
    pending: "Using a skill that costs MP gives a warning (it isn't blocked).",
    turnNote: "Silenced: no skills that need mana, no speaking."
  },
  knockdown: {
    core: "prone", kind: "status", auto: "partial", stacks: null, duration: { mode: "permanent" },
    changes: () => [["flags.prone", 1]],
    rules: "You are knocked prone. While prone you move at 1/4th speed, enemies attacking you have a + 4 to hit, "
      + "attacks you make have a -2 to hit. You cannot fly, glide, or swim and will drop until knockdown is removed. "
      + "You can get up and remove knockdown by spending 1 AP.",
    pending: "Movement drops to ¼; the to-hit changes are reminders.",
    turnNote: "Knocked down: ¼ movement, +4 to hit you, −2 on your attacks. Spend 1 AP to get up."
  },
  soulBurn: {
    core: "curse", kind: "status", auto: "no", stacks: { max: 0, label: "stack" }, decay: 1, duration: { mode: "permanent" },
    rules: "The next time the target spends energy they take true dmg equal to the amount spent, Stacks. Degrades by 1 "
      + "stack per turn."
  },
  fear: {
    core: "fear", kind: "status", auto: "partial", stacks: { max: 3, label: "tier" }, decay: 1, duration: { mode: "permanent" },
    changes: n => [["rolls.all", -Math.min(2, n)]],
    rules: "Tier 1 and 2 lower all rolls by 1 or 2 respectively, Fear Tier 3 skips your turn. Fear degrades by 1 tier "
      + "each turn and can't exceed Tier 3. If you resist fear you can't be feared by the same source unless the source "
      + "is magical.",
    pending: "Skipping the turn at tier 3 is a reminder.",
    turnNote: "Fear: tier 3 skips this turn."
  },
  stun: {
    core: "stun", kind: "status", auto: "reminder", stacks: null, duration: { mode: "turns", value: 1, tick: "end" },
    rules: "−1 AP, lasts 1 turn, doesn't stack.",
    turnNote: "Stunned: −1 AP this turn."
  },
  haste: {
    core: "hover", kind: "status", auto: "reminder", stacks: null, duration: { mode: "turns", value: 1, tick: "end" },
    rules: "+1 AP.",
    turnNote: "Haste: +1 AP this turn."
  },
  slow: {
    core: "sleep", kind: "status", auto: "reminder", stacks: null, duration: { mode: "turns", value: 1, tick: "end" },
    rules: "−1 AP.",
    turnNote: "Slowed: −1 AP this turn."
  }
};

/** How long a status lasts. */
export const DURATION_MODES = {
  permanent: "ELARIA.Status.duration.permanent",   // until removed (or cured)
  turns: "ELARIA.Status.duration.turns",           // a number of the unit's own turns
  rounds: "ELARIA.Status.duration.rounds",         // a number of combat rounds
  combat: "ELARIA.Status.duration.combat",         // until the combat ends
  rest: "ELARIA.Status.duration.rest"              // until a long rest
};

/** When a "turns" duration (and stack decay) counts down: at the start or the end of the unit's turn. */
export const TICK_WHEN = { end: "ELARIA.Status.tick.end", start: "ELARIA.Status.tick.start" };

/** Resources a status can grant temporary points of when it's applied. */
export const GRANT_RESOURCES = ["hp", "mp", "ftg"];

/**
 * Everything a custom status can change: key (under system.fx), label, group, and which actor types have it.
 * Built on first use (the labels need the config and i18n ready).
 */
let catalog = null;
export function modifierTargets() {
  if (catalog) return catalog;
  const L = k => game.i18n.localize(k);
  const list = [];
  const add = (group, key, label, types = ["character", "monster"]) => list.push({ group, key, label, types });
  for (const k of ["all", "check", "skill", "damage", "initiative"]) add("rolls", `rolls.${k}`, L(`ELARIA.Status.target.rolls.${k}`));
  for (const [k, s] of Object.entries(ELARIA.stats)) add("stats", `stats.${k}`, L(s.label));
  for (const [k, row] of Object.entries(ELARIA.substats.defence.rows)) add("defence", `sub.${k}`, L(row.label));
  for (const [k, row] of Object.entries(ELARIA.substats.combat.rows)) {
    add("combat", `sub.${k}`, L(row.label), k === "lifePointsMax" ? ["character"] : ["character", "monster"]);
  }
  for (const k of ["equipLoad", "bagSlots"]) add("carrying", `sub.${k}`, L(ELARIA.substats.carrying.rows[k].label), ["character"]);
  for (const k of ["hp", "mp", "ftg"]) add("resources", `max.${k}`, game.i18n.format("ELARIA.Status.target.max", { res: L(`ELARIA.Resource.${k}`) }));
  for (const [k, label] of Object.entries(ELARIA.resistanceElements)) add("resist", `res.${k}`, label);
  for (const [k, label] of Object.entries(ELARIA.forms)) add("resist", `res.${k}`, L(label));
  add("mastery", "mastery.output", L("ELARIA.Status.target.output"), ["character"]);
  add("mastery", "mastery.categoryCap", L("ELARIA.Status.target.categoryCap"), ["character"]);
  catalog = list;
  return list;
}

/** Groups of modifierTargets, in order (for the editor's select). */
export const TARGET_GROUPS = {
  rolls: "ELARIA.Status.group.rolls",
  stats: "ELARIA.Status.group.stats",
  defence: "ELARIA.Defence.title",
  combat: "ELARIA.Combat.title",
  carrying: "ELARIA.Inventory.title",
  resources: "ELARIA.Status.group.resources",
  resist: "ELARIA.Resist.title",
  mastery: "ELARIA.Status.group.mastery"
};

/** The effect-only modifier slots (system.fx), all 0. Status changes add to these. */
export function emptyFx() {
  const zeros = keys => Object.fromEntries(keys.map(k => [k, 0]));
  return {
    rolls: zeros(["all", "check", "skill", "damage", "initiative"]),
    stats: zeros(Object.keys(ELARIA.stats)),
    sub: zeros(Object.values(ELARIA.substats).flatMap(g => Object.keys(g.rows))),
    max: zeros(["hp", "mp", "ftg"]),
    res: zeros([...Object.keys(ELARIA.resistanceElements), ...Object.keys(ELARIA.forms)]),
    mastery: zeros(["output", "categoryCap"]),
    flags: zeros(["immobilized", "prone"])
  };
}

/** Movement after statuses: Immobilized → 0, Knockdown → ¼ (rounded down), never below 0. */
export function movementAfterStatuses(mv, fx) {
  if (fx?.flags?.immobilized > 0) return 0;
  if (fx?.flags?.prone > 0) return Math.max(0, Math.floor(mv / 4));
  return Math.max(0, mv);
}
