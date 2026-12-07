import { MECHANICAL, DURATION_MODES, GRANT_RESOURCES, modifierTargets } from "./definitions.mjs";

/**
 * Status effects: the logic. A status is an Active Effect with flags.elaria.status:
 *   key          a MECHANICAL id, or "custom"
 *   stacks       current stacks / tier / stage (1 for statuses that don't stack)
 *   maxStacks    custom only (0 = no limit); mechanical ones use their definition
 *   stackLabel   custom only: "stack", "tier" or "stage"
 *   decay        stacks lost at the end of each of the unit's turns (custom; mechanical: definition)
 *   duration     { mode: permanent | turns | rounds | combat | rest, value: turns / rounds left, tick: start | end }
 *   modifiers    [{ key, value, perStack }]: extra (custom) changes, key under system.fx (see definitions.mjs)
 *   grants       { hp, mp, ftg, loseOnEnd }: temporary points given when applied
 *   granted      what was actually given (taken back, if loseOnEnd, when it ends)
 *   appliedKey   the turn it was applied on (a status put on during your own turn doesn't count that turn down)
 *   notes        extra notes (custom description is the effect's own description)
 *
 * The changes the status makes are the Active Effect's changes (rebuilt whenever stacks or modifiers change), so
 * Foundry applies them like any other effect; durations are counted here, on the unit's own turns (the action
 * windows don't follow Foundry's own effect durations).
 */

const L = k => game.i18n.localize(k);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
export const CUSTOM_STATUS = "elaria-custom";      // status id custom statuses carry, so their icon shows on the token

/* ------------------------------------------------------------------ */
/*  Reading                                                             */
/* ------------------------------------------------------------------ */

/** Everything the Status tab and the rules need about one effect (null: not an Elaria status). */
export function statusInfo(effect) {
  const s = effect?.flags?.elaria?.status;
  if (!s) return null;
  const def = MECHANICAL[s.key] ?? null;
  const stacking = def ? !!def.stacks : (s.maxStacks ?? 1) !== 1;
  return {
    effect, id: effect.id, key: s.key, def, custom: !def,
    name: effect.name, img: effect.img,
    stacks: Math.max(1, Number(s.stacks) || 1),
    stacking,
    maxStacks: def ? (def.stacks?.max ?? 1) : (Number(s.maxStacks) || 0),
    stackLabel: def?.stacks?.label ?? s.stackLabel ?? "stack",
    decay: def ? (def.decay ?? 0) + (Number(s.decay) || 0) : (Number(s.decay) || 0),
    duration: { mode: "permanent", value: 0, tick: "end", ...(s.duration ?? {}) },
    modifiers: Array.isArray(s.modifiers) ? s.modifiers : [],
    grants: s.grants ?? {},
    granted: s.granted ?? {},
    appliedKey: s.appliedKey ?? "",
    notes: s.notes ?? "",
    amount: s.amount ?? def?.amount ?? "",
    auto: def?.auto ?? "yes",
    pending: def?.pending ?? "",
    rules: def?.rules ?? "",
    description: effect.description ?? "",
    disabled: !!effect.disabled
  };
}

/** The actor's Elaria statuses. */
export function actorStatuses(actor) {
  return (actor?.effects ?? []).map(statusInfo).filter(s => s);
}

/** Does the actor have this mechanical status (and it isn't switched off)? */
export function hasStatus(actor, key) {
  return actorStatuses(actor).some(s => s.key === key && !s.disabled);
}

/** The key of the turn being played now (to know a status was put on during the unit's own turn). */
export function currentTurnKey(combat = game.combat) {
  if (!combat?.started) return "";
  return combat.flags?.elaria?.windowKey || `${combat.round}:${combat.turn}`;
}

/* ------------------------------------------------------------------ */
/*  Changes                                                             */
/* ------------------------------------------------------------------ */

/** The Active Effect changes for a status at a number of stacks: the definition's, then the modifiers. */
export function buildChanges({ key, stacks = 1, modifiers = [] }) {
  const def = MECHANICAL[key];
  const pairs = [...(def?.changes?.(stacks) ?? [])];
  for (const m of modifiers) {
    const v = Number(m.value) || 0;
    if (!m.key || !v) continue;
    pairs.push([m.key, m.perStack ? v * stacks : v]);
  }
  const ADD = CONST.ACTIVE_EFFECT_MODES.ADD;
  return pairs.filter(([, v]) => v).map(([k, v]) => ({ key: `system.fx.${k}`, mode: ADD, value: String(v) }));
}

/** "Fin −1, Mv −4" for the list (the changes this status makes right now). */
export function modifierSummary(info) {
  const labels = Object.fromEntries(modifierTargets().map(t => [t.key, t.label]));
  const sums = new Map();
  for (const c of buildChanges(info)) {
    const k = c.key.replace(/^system\.fx\./, "");
    sums.set(k, (sums.get(k) ?? 0) + Number(c.value));
  }
  const special = { "flags.immobilized": L("ELARIA.Status.summary.immobilized"), "flags.prone": L("ELARIA.Status.summary.prone") };
  return [...sums].map(([k, v]) => special[k] ?? `${labels[k] ?? k} ${v > 0 ? "+" : "−"}${Math.abs(v)}${k.startsWith("res.") ? "%" : ""}`);
}

/** "2 turns left" / "Until removed" … */
export function durationText(info) {
  const d = info.duration;
  const n = Number(d.value) || 0;
  switch (d.mode) {
    case "turns": return game.i18n.format(n === 1 ? "ELARIA.Status.left.turn" : "ELARIA.Status.left.turns", { n })
      + ` (${L(d.tick === "start" ? "ELARIA.Status.tick.startShort" : "ELARIA.Status.tick.endShort")})`;
    case "rounds": return game.i18n.format(n === 1 ? "ELARIA.Status.left.round" : "ELARIA.Status.left.rounds", { n });
    default: return L(DURATION_MODES[d.mode] ?? DURATION_MODES.permanent);
  }
}

/* ------------------------------------------------------------------ */
/*  Making, stacking, removing                                          */
/* ------------------------------------------------------------------ */

/** Default flags for a mechanical status (also used by Foundry's token menu, see registerStatusEffects). */
export function defaultFlags(key, overrides = {}) {
  const def = MECHANICAL[key];
  return {
    key, stacks: 1, decay: 0,
    duration: foundry.utils.deepClone(def?.duration ?? { mode: "permanent" }),
    modifiers: [], grants: {}, granted: {}, notes: "", appliedKey: currentTurnKey(),
    ...overrides
  };
}

/**
 * Put a status on an actor. A mechanical status the actor already has gains stacks instead (up to its maximum).
 * @param {Actor} actor
 * @param {object} data  { key, stacks, name, img, description, duration, modifiers, grants, maxStacks, stackLabel,
 *                         decay, notes, showOnToken }
 */
export async function addStatus(actor, data) {
  if (!actor) return null;
  const key = data.key ?? "custom";
  const def = MECHANICAL[key];
  const stacks = Math.max(1, Number(data.stacks) || 1);
  if (CONVERTS[key] || key === "rupture" || key === "burn" || key === "chill") return applyMechanical(actor, key, stacks, data);
  if (def) {
    const existing = actorStatuses(actor).find(s => s.key === key);
    if (existing) {
      if (!existing.stacking) {
        ui.notifications.info(game.i18n.format("ELARIA.Status.already", { name: existing.name, actor: actor.name }));
        return existing.effect;
      }
      return setStacks(existing.effect, existing.stacks + stacks);
    }
  }
  const flags = defaultFlags(key, {
    stacks: capStacks(def ? (def.stacks?.max ?? 1) : (Number(data.maxStacks) || 0), stacks, !!def?.stacks || (data.maxStacks ?? 1) !== 1),
    decay: Number(data.decay) || 0,
    modifiers: data.modifiers ?? [],
    grants: data.grants ?? {},
    notes: data.notes ?? "",
    ...(data.duration ? { duration: data.duration } : {}),
    ...(data.amount ? { amount: data.amount } : {}),
    ...(def ? {} : { maxStacks: Number(data.maxStacks ?? 1), stackLabel: data.stackLabel ?? "stack" })
  });
  const effectData = {
    name: data.name || (def ? L(`ELARIA.Status.name.${key}`) : L("ELARIA.Status.customName")),
    img: data.img || (def ? statusImg(key) : "icons/svg/aura.svg"),
    description: data.description ?? (def?.rules ?? ""),
    statuses: def ? [key] : (data.showOnToken === false ? [] : [CUSTOM_STATUS]),
    changes: buildChanges({ key, stacks: flags.stacks, modifiers: flags.modifiers }),
    flags: { elaria: { status: flags } }
  };
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [effectData], { elariaStatus: true });
  if (effect) await giveGrants(actor, effect);
  return effect;
}

const capStacks = (max, n, stacking) => (!stacking ? 1 : max > 0 ? Math.min(max, n) : n);

/**
 * Stacking past the maximum turns into another status (Bleed → Rupture, Burn → Scorch, Chill → Frozen): a stack
 * added at the maximum applies one of the other instead, and the stacks go back to 0.
 */
const CONVERTS = { bleed: "rupture", burn: "scorch", chill: "frozen" };

/** Hooks other code can set (dot.mjs): rolling Rupture's damage straight away. */
export const statusHooks = { rupture: null, tick: null };

/**
 * Adding Bleed, Burn, Chill or Rupture, with their rules:
 *  - Burn and Chill can't both be on a unit: applying one removes the other instead of being applied.
 *  - Burn on a Frozen unit thaws it into 3 Chill (the Burn isn't applied). Frozen units are immune to Chill.
 *  - Past their maximum they convert (see CONVERTS); several stacks at once count one by one.
 *  - Rupture isn't kept: it deals its damage straight away (statusHooks.rupture).
 */
export async function applyMechanical(actor, key, n, data = {}) {
  const has = k => actorStatuses(actor).find(s => s.key === k);
  const notes = [];
  const say = (k, d = {}) => notes.push(game.i18n.format(`ELARIA.Status.rule.${k}`, { actor: actor.name, ...d }));
  let result = null;
  if (key === "rupture") {
    say("rupture", { n });
    await statusNote(actor, notes.map(t => `<li>${esc(t)}</li>`));
    return statusHooks.rupture?.(actor, n) ?? null;
  }
  if (key === "burn" && has("frozen")) {
    await removeStatus(has("frozen").effect);
    await removeStatus(has("chill")?.effect);
    result = await createPlain(actor, "chill", 3);
    say("thawed");
    await statusNote(actor, notes.map(t => `<li>${esc(t)}</li>`));
    return result;
  }
  if (key === "chill" && has("frozen")) {
    say("frozenImmune");
    await statusNote(actor, notes.map(t => `<li>${esc(t)}</li>`));
    return null;
  }
  const opposite = { burn: "chill", chill: "burn" }[key];
  if (opposite && has(opposite)) {
    const other = has(opposite);
    await removeStatus(other.effect);
    say("cancelled", { applied: L(`ELARIA.Status.name.${key}`), removed: other.name });
    await statusNote(actor, notes.map(t => `<li>${esc(t)}</li>`));
    return null;
  }
  const max = MECHANICAL[key].stacks?.max ?? 1;
  const existing = has(key);
  let cur = existing?.stacks ?? 0, converted = 0;
  for (let i = 0; i < n; i++) {
    if (key === "chill" && converted) break;           // frozen now: immune to the rest
    if (cur < max) cur++;
    else { converted++; cur = 0; }
  }
  if (existing) result = cur > 0 ? await setStacks(existing.effect, cur) : await removeStatus(existing.effect);
  else if (cur > 0) result = await createPlain(actor, key, cur, data);
  if (converted) {
    const into = CONVERTS[key];
    say("converted", { from: L(`ELARIA.Status.name.${key}`), into: L(`ELARIA.Status.name.${into}`), n: converted });
    await statusNote(actor, notes.map(t => `<li>${esc(t)}</li>`));
    if (into === "rupture") await statusHooks.rupture?.(actor, converted);
    else {
      const there = has(into);
      if (there && there.stacking) await setStacks(there.effect, there.stacks + converted);
      else if (!there) await createPlain(actor, into, converted);
    }
  }
  return result;
}

/** Make a mechanical status straight away (no stacking rules). */
async function createPlain(actor, key, stacks, data = {}) {
  const def = MECHANICAL[key];
  const flags = defaultFlags(key, {
    stacks: capStacks(def.stacks?.max ?? 1, stacks, !!def.stacks),
    notes: data.notes ?? "",
    ...(data.duration ? { duration: data.duration } : {}),
    ...(data.amount ? { amount: data.amount } : {})
  });
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: L(`ELARIA.Status.name.${key}`), img: statusImg(key), description: def.rules, statuses: [key],
    changes: buildChanges({ key, stacks: flags.stacks, modifiers: [] }),
    flags: { elaria: { status: flags } }
  }], { elariaStatus: true });
  return effect;
}

/** Cure (Bleed, Burn, Chill, Poison), High Cure (also Scorch and Frozen) or an antidote (Toxins). */
export const CURES = {
  cure: ["bleed", "burn", "chill", "poison"],
  highCure: ["bleed", "burn", "chill", "poison", "scorch", "frozen"],
  antidote: ["toxins"]
};
export async function cureStatuses(actor, kind) {
  const keys = CURES[kind] ?? [];
  const gone = actorStatuses(actor).filter(s => keys.includes(s.key));
  if (!gone.length) {
    ui.notifications.info(game.i18n.format("ELARIA.Status.cure.nothing", { actor: actor.name }));
    return [];
  }
  await actor.deleteEmbeddedDocuments("ActiveEffect", gone.map(s => s.id));
  await statusNote(actor, [`<li>${esc(game.i18n.format("ELARIA.Status.cure.done", {
    cure: L(`ELARIA.Status.cure.${kind}`), names: gone.map(s => s.name).join(", ") }))}</li>`]);
  return gone;
}

/** Healing from a card cures Bleed. */
export async function healCuresBleed(actor) {
  const bleed = actorStatuses(actor).find(s => s.key === "bleed");
  if (!bleed) return;
  await removeStatus(bleed.effect);
  await statusNote(actor, [`<li>${esc(game.i18n.format("ELARIA.Status.rule.bleedHealed", { actor: actor.name }))}</li>`]);
}

/** Poison and Toxins end at 0 HP (updateActor, the GM's client). */
export async function onHpZeroStatuses(actor, changes) {
  if (!game.users.activeGM?.isSelf) return;
  if (foundry.utils.getProperty(changes, "system.resources.hp.value") === undefined) return;
  if ((Number(actor.system.resources?.hp?.value) || 0) > 0) return;
  const gone = actorStatuses(actor).filter(s => s.key === "poison" || s.key === "toxins");
  if (!gone.length) return;
  await actor.deleteEmbeddedDocuments("ActiveEffect", gone.map(s => s.id));
  await statusNote(actor, gone.map(s => `<li>${game.i18n.format("ELARIA.Status.ended", { name: esc(s.name) })}</li>`));
}

/** Set a status's stacks (0 or less removes it). Rebuilds its changes. */
export async function setStacks(effect, n) {
  const info = statusInfo(effect);
  if (!info) return null;
  if (n <= 0) return removeStatus(effect);
  const stacks = capStacks(info.maxStacks, Math.round(n), info.stacking);
  if (stacks === info.stacks) return effect;
  await effect.update({ "flags.elaria.status.stacks": stacks, changes: buildChanges({ ...info, stacks }) });
  return effect;
}

/** Change a status (from the editor): flags, name, icon, description; its changes are rebuilt. */
export async function updateStatus(effect, data) {
  const info = statusInfo(effect);
  if (!info) return null;
  const flags = foundry.utils.mergeObject(foundry.utils.deepClone(effect.flags.elaria.status), data.flags ?? {}, { inplace: false });
  if (data.flags?.modifiers) flags.modifiers = data.flags.modifiers;
  flags.stacks = capStacks(info.def ? info.maxStacks : (Number(flags.maxStacks) || 0), Math.max(1, Number(flags.stacks) || 1),
    info.def ? info.stacking : (Number(flags.maxStacks ?? 1) !== 1));
  const update = { "flags.elaria.status": flags, changes: buildChanges({ key: info.key, stacks: flags.stacks, modifiers: flags.modifiers }) };
  if (data.name !== undefined) update.name = data.name;
  if (data.img !== undefined) update.img = data.img;
  if (data.description !== undefined) update.description = data.description;
  if (data.showOnToken !== undefined && info.custom) update.statuses = data.showOnToken ? [CUSTOM_STATUS] : [];
  await effect.update(update);
  return effect;
}

/** Take a status off (temporary points it granted go too, if set to). */
export async function removeStatus(effect) {
  if (!effect) return null;
  return effect.delete();
}

/** Give a new status's temporary HP / MP / FTG. */
async function giveGrants(actor, effect) {
  const info = statusInfo(effect);
  const update = {}, granted = {};
  for (const k of GRANT_RESOURCES) {
    const n = Math.max(0, Math.round(Number(info.grants?.[k]) || 0));
    const res = actor.system.resources?.[k];
    if (!n || !res) continue;
    update[`system.resources.${k}.temp`] = (res.temp ?? 0) + n;
    granted[k] = n;
  }
  if (!Object.keys(update).length) return;
  await actor.update(update);
  await effect.update({ "flags.elaria.status.granted": granted });
}

/** deleteActiveEffect (on the deleting user's client): take back leftover temporary points if the status says so. */
export async function onStatusDeleted(effect, options, userId) {
  if (userId !== game.user.id) return;
  const info = statusInfo(effect);
  const actor = effect.parent;
  if (!info?.grants?.loseOnEnd || !(actor instanceof Actor)) return;
  const update = {};
  for (const [k, n] of Object.entries(info.granted ?? {})) {
    const res = actor.system.resources?.[k];
    if (!res || !n) continue;
    update[`system.resources.${k}.temp`] = Math.max(0, (res.temp ?? 0) - n);
  }
  if (Object.keys(update).length) await actor.update(update);
}

/** preCreateActiveEffect: a mechanical status made some other way (token menu, a macro) gets its Elaria data. */
export function onStatusPreCreate(effect, data, options = {}) {
  const key = [...(effect.statuses ?? [])].find(s => MECHANICAL[s]);
  if (!key) return;
  const actor = effect.parent;
  // Token menu / macros: statuses with their own rules go through applyMechanical (which makes the effect itself).
  if (!options.elariaStatus && actor instanceof Actor && ["burn", "chill", "rupture"].includes(key)) {
    applyMechanical(actor, key, 1);
    return false;
  }
  const flags = { ...defaultFlags(key), ...(effect.flags?.elaria?.status ?? {}), key };
  if (!flags.appliedKey) flags.appliedKey = currentTurnKey();
  effect.updateSource({
    "flags.elaria.status": flags,
    changes: buildChanges({ key, stacks: flags.stacks ?? 1, modifiers: flags.modifiers ?? [] }),
    description: effect.description || MECHANICAL[key].rules
  });
}

/* ------------------------------------------------------------------ */
/*  Foundry's status list                                               */
/* ------------------------------------------------------------------ */

let coreImages = new Map();
export const statusImg = key => coreImages.get(MECHANICAL[key]?.core) ?? "icons/svg/aura.svg";

/**
 * init: Elaria's statuses replace Foundry's in the token menu (Defeated, Unconscious and Invisible are kept). Each
 * borrows the icon of the Foundry status it matches, so the image is always there.
 */
export function registerStatusEffects() {
  const core = CONFIG.statusEffects ?? [];
  coreImages = new Map(core.map(s => [s.id, s.img ?? s.icon]));
  const keep = id => core.find(s => s.id === id);
  CONFIG.statusEffects = [
    keep("dead"),
    keep("unconscious"),
    ...Object.entries(MECHANICAL).map(([key, def]) => ({
      id: key,
      name: `ELARIA.Status.name.${key}`,
      img: statusImg(key),
      description: def.rules,
      changes: buildChanges({ key, stacks: 1 }),
      flags: { elaria: { status: { key, stacks: 1, decay: 0, duration: foundry.utils.deepClone(def.duration),
        modifiers: [], grants: {}, granted: {}, notes: "" } } }
    })),
    keep("invisible")
  ].filter(s => s);
}

/* ------------------------------------------------------------------ */
/*  Turns: durations, decay, reminders (the GM's client)                */
/* ------------------------------------------------------------------ */

/**
 * The unit's turn ends (phase "end") or starts ("start"): count "turns" durations down (those set to count at
 * that point), lose decaying stacks (at the end), and remind of statuses with turn notes (at the start).
 * A status put on during this same turn doesn't count down at its end.
 * @param {Combatant} combatant
 * @param {"start"|"end"} phase
 * @param {string} turnKey  key of the turn ending / starting (currentTurnKey at that time)
 */
export async function tickStatuses(combatant, phase, turnKey) {
  const actor = combatant?.actor;
  if (!actor || !game.users.activeGM?.isSelf) return;
  const lines = [];
  for (const info of actorStatuses(actor)) {
    if (info.disabled) continue;
    const fresh = phase === "end" && info.appliedKey && info.appliedKey === turnKey;
    if (phase === "start" && info.def?.turnNote) lines.push(`<li class="note">${esc(info.def.turnNote)}</li>`);
    if (fresh) continue;
    let stacks = info.stacks;
    let left = Number(info.duration.value) || 0;
    let ends = false;
    if (info.duration.mode === "turns" && (info.duration.tick ?? "end") === phase) {
      left -= 1;
      if (left <= 0) ends = true;
    }
    if (phase === "end" && info.decay > 0 && info.stacking) {
      stacks = Math.max(0, stacks - info.decay);
      if (stacks <= 0) ends = true;
    }
    if (ends) {
      await removeStatus(info.effect);
      lines.push(`<li>${game.i18n.format("ELARIA.Status.ended", { name: esc(info.name) })}</li>`);
      continue;
    }
    const update = {};
    if (left !== (Number(info.duration.value) || 0)) update["flags.elaria.status.duration.value"] = left;
    if (stacks !== info.stacks) {
      update["flags.elaria.status.stacks"] = stacks;
      update.changes = buildChanges({ ...info, stacks });
      lines.push(`<li>${game.i18n.format("ELARIA.Status.decayed", { name: esc(info.name), from: info.stacks, to: stacks })}</li>`);
    }
    if (Object.keys(update).length) await info.effect.update(update);
  }
  if (lines.length) await statusNote(actor, lines);
  if (phase === "start") await statusHooks.tick?.(actor, turnKey);   // damage / healing over time (dot.mjs)
}

/** A round ended: count "rounds" durations down on everyone in the combat. */
export async function tickRounds(combat) {
  if (!game.users.activeGM?.isSelf) return;
  for (const actor of combatActors(combat)) {
    const lines = [];
    for (const info of actorStatuses(actor)) {
      if (info.disabled || info.duration.mode !== "rounds") continue;
      const left = (Number(info.duration.value) || 0) - 1;
      if (left <= 0) {
        await removeStatus(info.effect);
        lines.push(`<li>${game.i18n.format("ELARIA.Status.ended", { name: esc(info.name) })}</li>`);
      } else await info.effect.update({ "flags.elaria.status.duration.value": left });
    }
    if (lines.length) await statusNote(actor, lines);
  }
}

/** deleteCombat: statuses that last "until the combat ends" go. */
export async function endCombatStatuses(combat) {
  if (!game.users.activeGM?.isSelf) return;
  for (const actor of combatActors(combat)) {
    const ending = actorStatuses(actor).filter(s => s.duration.mode === "combat");
    if (!ending.length) continue;
    await actor.deleteEmbeddedDocuments("ActiveEffect", ending.map(s => s.id));
    await statusNote(actor, ending.map(s => `<li>${game.i18n.format("ELARIA.Status.ended", { name: esc(s.name) })}</li>`));
  }
}

/** A long rest: statuses that last "until a long rest" go. Returns their names. */
export async function longRestStatuses(actor) {
  const ending = actorStatuses(actor).filter(s => s.duration.mode === "rest");
  if (ending.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ending.map(s => s.id));
  return ending.map(s => s.name);
}

function combatActors(combat) {
  return [...new Set((combat?.combatants ?? []).map(c => c.actor).filter(a => a))];
}

/** One chat card per unit and turn (whispered to the GM for units no player owns). */
async function statusNote(actor, lines) {
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="elaria chat-card status-note"><p><i class="fa-solid fa-hourglass-half"></i> `
      + `${game.i18n.format("ELARIA.Status.noteTitle", { name: esc(actor.name) })}</p><ul>${lines.join("")}</ul></div>`,
    ...(actor.hasPlayerOwner ? {} : { whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id) })
  });
}

/**
 * combatTurnChange (Foundry's normal initiative, when action windows are off): the turn that ended counts down
 * (its start-of-turn statuses first if it never pressed Start turn). The new unit's start-of-turn statuses wait
 * for its Start turn. With action windows on, turn-order.mjs does this itself.
 * @param {function} endTurnStatuses  turn-order.mjs's (passed in, to keep this module free of the turn code)
 */
export async function onCoreTurnChange(combat, prior, current, windowsOn, endTurnStatuses) {
  if (windowsOn || !game.users.activeGM?.isSelf) return;
  if ((current?.round ?? 0) < (prior?.round ?? 0) || (current?.round === prior?.round && current?.turn < prior?.turn)) return; // going back
  const ended = combat.combatants.get(prior?.combatantId);
  if (ended && prior?.round) await endTurnStatuses(combat, ended, `${prior.round}:${prior.turn}`, prior.round);
  if (prior?.round && current?.round > prior.round) await tickRounds(combat);
}

/* ------------------------------------------------------------------ */
/*  Small reminders                                                     */
/* ------------------------------------------------------------------ */

/** Using an item that costs MP while Silenced: a warning (it isn't blocked). */
export function warnIfSilenced(actor, item, mpCost) {
  if (mpCost > 0 && hasStatus(actor, "silenced")) {
    ui.notifications.warn(game.i18n.format("ELARIA.Status.silencedWarn", { name: actor.name, item: item.name }));
  }
}
