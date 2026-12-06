import { appliedEntry } from "../combat/damage.mjs";

/**
 * GM: point a roll card at other tokens, for when the wrong token was targeted (or none was) when it was rolled.
 * Uses the GM's own Foundry targets (T key / targeting tool):
 *  - "Use my targets" under the card: the card's targets become the GM's targets, in order.
 *  - The crosshair on one target row: that row becomes the GM's (first) target.
 * Works on damage cards (Apply buttons; the numbers are worked out for the new target when applied) and on skill
 * cards (the pass / fail rows; a changed row's pass / fail is cleared, and the damage roll goes to the new tokens).
 * A row whose damage was already applied can't be moved: undo it first.
 */

const L = k => game.i18n.localize(k);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** renderChatMessageHTML: show the target names from the flags (they may have changed) and add the GM's controls. */
export function renderRetarget(message, html) {
  const flags = message.flags?.elaria ?? {};
  const damage = flags.damage, verdict = flags.verdict;
  if (!html || (!damage?.targets?.length && !verdict?.targets?.length)) return;

  // Names on the rolled results follow the card's current targets.
  if (damage?.targets?.length) {
    const names = html.querySelectorAll(".targets .target .target-name");
    damage.targets.forEach((t, i) => {
      if (names[i] && t.name) names[i].innerHTML = `<i class="fa-solid fa-crosshairs"></i> ${esc(t.name)}`;
    });
    const aoe = html.querySelector(".aoe-targets");
    if (aoe && damage.targets.some(t => t.tokenUuid)) {
      aoe.innerHTML = `<i class="fa-solid fa-crosshairs"></i> ${esc(game.i18n.format("ELARIA.Dice.aoeAll", { n: damage.targets.length }))}: `
        + esc(damage.targets.map(t => t.name).join(", "));
    }
  }
  if (!game.user.isGM) return;

  // Crosshair on each row (damage Apply rows and skill pass / fail rows carry data-index).
  for (const row of html.querySelectorAll(".damage-apply [data-index], .skill-verdicts [data-index]")) {
    if (row.querySelector(".retarget-one")) continue;
    const a = document.createElement("a");
    a.className = "retarget-one";
    a.dataset.tooltip = L("ELARIA.Retarget.oneHint");
    a.innerHTML = `<i class="fa-solid fa-crosshairs"></i>`;
    a.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      retarget(message, Number(row.dataset.index));
    });
    row.append(a);
  }

  // "Use my targets" for the whole card.
  const box = html.querySelector(".damage-apply") ?? html.querySelector(".skill-verdicts");
  if (!box || html.querySelector(".retarget-bar")) return;
  const bar = document.createElement("div");
  bar.className = "retarget-bar";
  bar.innerHTML = `<button type="button" data-tooltip="${esc(L("ELARIA.Retarget.allHint"))}">`
    + `<i class="fa-solid fa-crosshairs"></i> ${L("ELARIA.Retarget.all")}</button>`;
  bar.querySelector("button").addEventListener("click", ev => {
    ev.preventDefault();
    retarget(message, null);
  });
  box.after(bar);
}

/** Point one row (index) or every row (null) of the card at the GM's current targets. */
export async function retarget(message, index) {
  const tokens = [...(game.user.targets ?? [])].map(t => t.document).filter(t => t);
  if (!tokens.length) return ui.notifications.warn(L("ELARIA.Retarget.noTargets"));
  const flags = message.flags?.elaria ?? {};
  const dmg = flags.damage?.targets ? foundry.utils.deepClone(flags.damage.targets) : null;
  const ver = flags.verdict?.targets ? foundry.utils.deepClone(flags.verdict.targets) : null;
  const results = flags.verdict?.results ? [...flags.verdict.results] : null;
  const count = (dmg ?? ver).length;
  const slots = index === null ? [...Array(count).keys()] : [index];
  let changed = 0;
  const stuck = [];
  slots.forEach((slot, k) => {
    const token = index === null ? tokens[k] : tokens[0];
    if (!token || slot >= count) return;
    if (dmg?.[slot]) {
      const old = dmg[slot].tokenUuid ? fromUuidSync(dmg[slot].tokenUuid)?.actor : null;
      if (old && appliedEntry(old, message.id, slot)) return stuck.push(old.name);
      dmg[slot] = { ...dmg[slot], tokenUuid: token.uuid, name: token.name };
    }
    if (ver?.[slot]) {
      if (ver[slot].uuid !== token.uuid && results) results[slot] = null;
      ver[slot] = { ...ver[slot], uuid: token.uuid, name: token.name };
    }
    changed++;
  });
  if (stuck.length) ui.notifications.warn(game.i18n.format("ELARIA.Retarget.applied", { names: stuck.join(", ") }));
  if (!changed) return;
  const update = {};
  if (dmg) update["flags.elaria.damage.targets"] = dmg;
  if (ver) {
    update["flags.elaria.verdict.targets"] = ver;
    update["flags.elaria.verdict.results"] = results;
  }
  await message.update(update);
  if (index === null && tokens.length !== count) {
    ui.notifications.info(game.i18n.format("ELARIA.Retarget.countDiffers", { n: tokens.length, slots: count }));
  }
}
