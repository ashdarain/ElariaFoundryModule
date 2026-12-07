import { MECHANICAL } from "./definitions.mjs";
import { actorStatuses, statusHooks } from "./status.mjs";
import { applyDamage, appliedEntry, canApplyTo, computeDamage, defaultProfile, undoDamage } from "../combat/damage.mjs";

/**
 * Damage and healing over time (Bleed, Burn + Scorch, Toxins, Poison, Regen) and Rupture's instant damage.
 *
 * At the start of a unit's turn the GM's client posts a small prompt card with what will be rolled; whoever rolls
 * for that unit (its player if one is logged in, else the GM) gets a window to roll it. Rolling posts the result and
 * applies it: damage first, then healing (Ash, 2026-12-06). Each part is mitigated like its damage type (Ash):
 *   Bleed:   physical blunt → only natural armour (AR − AAR) and resistances
 *   Burn:    magical fire → MAR, fire resistance (+1d6 per Scorch stack, same type)
 *   Poison / Toxins: toxic → the Con mod, poison resistance. Poison can't bring the unit below 1 HP.
 *   Rupture: 4d6 true damage, nothing reduces it
 *   Regen:   1d6 healing per stack
 * The result is written into the same card (posted in the roller's name, so they can change it); it can be rolled
 * once, and then has an Undo for the HP it changed.
 */

const L = k => game.i18n.localize(k);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

const PROFILES = {
  bleed: { type: "blunt" },
  burn: { type: "magical", element: "fire" },
  toxins: { type: "toxic", element: "poison" },
  poison: { type: "toxic", element: "poison" },
  rupture: { type: "true" }
};
const profileFor = key => ({ ...defaultProfile(), ...(PROFILES[key] ?? {}) });

/** A formula that rolls (a bad one falls back to the default). */
function safeFormula(formula, fallback = "1d6") {
  const f = String(formula ?? "").trim();
  try { return f && Roll.validate(f) ? f : fallback; }
  catch { return fallback; }
}

/** What this unit rolls this turn, in order: damage, poison (it has a floor), healing. */
export function dotParts(actor) {
  const st = Object.fromEntries(actorStatuses(actor).filter(s => !s.disabled).map(s => [s.key, s]));
  const parts = [];
  const name = (key, s) => `${s.name}${s.stacking ? ` ${s.stacks}` : ""}`;
  if (st.bleed) parts.push({ key: "bleed", kind: "damage", label: name("bleed", st.bleed), formula: `${st.bleed.stacks}d6` });
  if (st.burn) {
    const scorch = st.scorch?.stacks ?? 0;
    parts.push({ key: "burn", kind: "damage",
      label: name("burn", st.burn) + (scorch ? ` + ${name("scorch", st.scorch)}` : ""),
      formula: `${st.burn.stacks}d6${scorch ? ` + ${scorch}d6` : ""}` });
  }
  if (st.toxins) parts.push({ key: "toxins", kind: "damage", label: st.toxins.name, formula: safeFormula(st.toxins.amount, MECHANICAL.toxins.amount) });
  if (st.poison) parts.push({ key: "poison", kind: "poison", label: name("poison", st.poison), formula: `${st.poison.stacks}d6` });
  if (st.regen) parts.push({ key: "regen", kind: "heal", label: name("regen", st.regen), formula: `${st.regen.stacks}d6` });
  return parts;
}

/** Who rolls for a unit: its player if one is logged in (their own character first), else the GM. */
export function rollerFor(actor) {
  const players = game.users.filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
  return players.find(u => u.character?.id === actor.id) ?? players[0] ?? game.users.activeGM ?? null;
}

const typeText = key => L(`ELARIA.Dot.type.${key}`);

/** Post the prompt card (the roller's client opens the window, see onDotMessage). */
export async function promptRoll(actor, parts, { title, roller }) {
  if (!actor || !parts.length || !roller) return null;
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  const rows = parts.map(p => `<li><b>${esc(p.label)}</b>: ${esc(p.formula)} <span class="type">${esc(typeText(p.key))}</span></li>`).join("");
  return ChatMessage.create({
    // The roller writes the result into this card, so it's theirs (only the GM can post in someone else's name).
    ...(game.user.isGM && roller.id !== game.user.id ? { author: roller.id } : {}),
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="elaria chat-card dot-prompt"><p class="title"><i class="fa-solid fa-droplet"></i> ${esc(title)}</p>`
      + `<ul>${rows}</ul><div class="dot-actions"></div></div>`,
    whisper: [...new Set([roller.id, ...gms])],
    flags: { elaria: { dot: { actorUuid: actor.uuid, roller: roller.id, title, parts } } }
  });
}

/** tickStatuses → start of the unit's turn: prompt for its damage / healing over time. */
async function promptTurn(actor) {
  const parts = dotParts(actor);
  if (!parts.length) return;
  return promptRoll(actor, parts, { title: game.i18n.format("ELARIA.Dot.turnTitle", { name: actor.name }), roller: rollerFor(actor) });
}

/** Rupture: its 4d6 true damage, straight away (rolled by whoever applied it if they may, else the unit's roller). */
async function promptRupture(actor, n) {
  const roller = canApplyTo(actor) ? game.user : (game.users.activeGM ?? rollerFor(actor));
  return promptRoll(actor, [{ key: "rupture", kind: "damage", label: n > 1 ? `${L("ELARIA.Status.name.rupture")} ×${n}` : L("ELARIA.Status.name.rupture"),
    formula: `${4 * n}d6` }], { title: game.i18n.format("ELARIA.Dot.ruptureTitle", { name: actor.name }), roller });
}

statusHooks.tick = promptTurn;
statusHooks.rupture = promptRupture;

const actorOf = dot => (dot?.actorUuid ? fromUuidSync(dot.actorUuid) : null);
const rolledOf = message => message?.flags?.elaria?.dot?.result ?? null;
const rolling = new Set();                              // prompts being rolled on this client (no double clicks)

/** createChatMessage: the roller gets the window. */
export function onDotMessage(message) {
  const dot = message.flags?.elaria?.dot;
  if (!dot || dot.roller !== game.user.id) return;
  if (!actorOf(dot) || rolledOf(message)) return;
  openDotWindow(message);
}

/** The small window: what will be rolled, Roll or Later (the card keeps a Roll button). */
export function openDotWindow(message) {
  const dot = message.flags.elaria.dot;
  const rows = dot.parts.map(p => `<li><b>${esc(p.label)}</b>: ${esc(p.formula)} <span class="type">${esc(typeText(p.key))}</span></li>`).join("");
  return new foundry.applications.api.DialogV2({
    window: { title: dot.title, icon: "fa-solid fa-droplet" },
    classes: ["elaria", "dot-dialog"],
    position: { width: 380 },
    content: `<ul class="dot-parts">${rows}</ul><p class="hint">${esc(L("ELARIA.Dot.order"))}</p>`,
    buttons: [
      { action: "roll", label: L("ELARIA.Dot.roll"), icon: "fa-solid fa-dice", default: true, callback: () => rollDot(message) },
      { action: "later", label: L("ELARIA.Dot.later"), icon: "fa-solid fa-clock" }
    ]
  }).render({ force: true });
}

/** Roll a prompt, write the result into its card and apply it (damage, then healing). */
export async function rollDot(message) {
  message = game.messages.get(message.id) ?? message;
  const dot = message.flags?.elaria?.dot;
  const actor = actorOf(dot);
  if (!actor) return ui.notifications.warn(L("ELARIA.Dot.noActor"));
  if (!canApplyTo(actor) || !message.canUserModify(game.user, "update")) return ui.notifications.warn(L("ELARIA.Damage.notYours"));
  if (rolledOf(message) || rolling.has(message.id)) return ui.notifications.info(L("ELARIA.Dot.alreadyRolled"));
  rolling.add(message.id);
  try { return await rollAndApply(message, dot, actor); }
  finally { rolling.delete(message.id); }
}

async function rollAndApply(message, dot, actor) {
  const rolls = [], rows = [];
  let damage = 0, heal = 0;
  const hp = actor.system.resources?.hp ?? { value: 0, temp: 0 };
  for (const part of dot.parts) {
    const roll = await new Roll(safeFormula(part.formula)).evaluate();
    rolls.push(roll);
    if (part.kind === "heal") {
      heal += roll.total;
      rows.push({ part, rolled: roll.total, dealt: roll.total, heal: true });
      continue;
    }
    const c = computeDamage({ hits: [roll.total], flat: 0, crit: false }, profileFor(part.key), 0, actor);
    let dealt = c.final;
    let capped = false;
    if (dealt < 0) {                                    // resistance over 100 %: heals
      heal += -dealt;
      rows.push({ part, rolled: roll.total, dealt, c, heal: true });
      continue;
    }
    if (part.kind === "poison") {                       // can't bring the unit below 1 HP
      const temp = Number(hp.temp) || 0, value = Number(hp.value) || 0;
      const fromTemp = Math.min(temp, damage);
      const valueAfter = Math.max(0, value - (damage - fromTemp));
      const room = valueAfter >= 1 ? (temp - fromTemp) + valueAfter - 1 : 0;
      if (dealt > room) { dealt = Math.max(0, room); capped = true; }
    }
    damage += dealt;
    rows.push({ part, rolled: roll.total, dealt, c, capped });
  }

  const showMath = game.user.isGM || actor.hasPlayerOwner;
  const lines = rows.map(r => {
    const math = showMath && r.c ? ` <span class="math">(${r.rolled}${r.c.armour.value ? ` − ${r.c.armour.value} ${esc(r.c.armour.label)}` : ""}`
      + `${r.c.res.value ? `, ${r.c.res.value > 0 ? "−" : "+"}${Math.abs(r.c.res.value)}%` : ""})</span>` : "";
    const val = r.heal ? `<span class="heal">+${Math.abs(r.dealt)} HP</span>` : `<span class="dmg">${r.dealt}</span>`;
    return `<li><b>${esc(r.part.label)}</b>: ${val}${math}${r.capped ? ` <span class="capped">${esc(L("ELARIA.Dot.poisonFloor"))}</span>` : ""}</li>`;
  }).join("");
  // Dice So Nice (if installed) shows the dice; the card itself is changed rather than a new one posted.
  if (game.dice3d) await Promise.all(rolls.map(r => game.dice3d.showForRoll(r, game.user, true).catch(() => null)));
  else foundry.audio?.AudioHelper?.play({ src: CONFIG.sounds.dice }, true);
  await message.update({
    content: `<div class="elaria chat-card dot-result"><p class="title"><i class="fa-solid fa-droplet"></i> ${esc(dot.title)}</p>`
      + `<ul>${lines}</ul><p class="total">${game.i18n.format("ELARIA.Dot.total", { damage, heal })}</p><div class="dot-actions"></div></div>`,
    rolls: rolls.map(r => r.toJSON()),
    // Players' results are public (like their other damage); monsters' stay with the GM.
    whisper: actor.hasPlayerOwner ? [] : game.users.filter(u => u.isGM).map(u => u.id),
    "flags.elaria.dot.result": { damage, heal }
  });
  const label = dot.title;
  if (damage > 0) await applyDamage(actor, damage, { messageId: message.id, index: 0, label, quiet: true, keepBleed: true });
  if (heal > 0) await applyDamage(actor, -heal, { messageId: message.id, index: 1, label, quiet: true, keepBleed: true });
  ui.chat?.updateMessage?.(game.messages.get(message.id) ?? message);
  return message;
}

/** renderChatMessageHTML: Roll on prompts, Undo on results (for whoever may change the unit's HP). */
export function renderDotCard(message, html) {
  html = html instanceof HTMLElement ? html : html?.[0];
  const flags = message.flags?.elaria ?? {};
  const box = html?.querySelector(".dot-actions");
  if (!box || !flags.dot) return;
  const actor = actorOf(flags.dot);
  if (!actor || !canApplyTo(actor)) return;
  const button = (icon, label, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<i class="fa-solid ${icon}"></i> ${esc(label)}`;
    b.addEventListener("click", ev => { ev.preventDefault(); fn(b); });
    box.append(b);
    return b;
  };
  if (!rolledOf(message)) {
    if (message.canUserModify(game.user, "update")) button("fa-dice", L("ELARIA.Dot.roll"), () => rollDot(message));
    return;
  }
  const applied = [0, 1].filter(i => appliedEntry(actor, message.id, i));
  if (!applied.length) return;
  button("fa-rotate-left", L("ELARIA.Dot.undo"), async b => {
    b.disabled = true;
    for (const i of applied) await undoDamage(actor, message.id, i);
    ui.chat?.updateMessage?.(message);
  });
}
