import { MECHANICAL } from "./definitions.mjs";
import { addStatus, statusImg } from "./status.mjs";
import { chooseStatus } from "./status-ui.mjs";
import { hitTargets } from "../dice/verdict-card.mjs";

/**
 * Statuses a mastery, monster ability or weapon applies (item.system.statusApps). Each entry is what addStatus
 * takes: a status from the rules ({ key, stacks, duration?, modifiers?, notes?, amount? }) or a custom one
 * ({ key: "custom", name, img, description, stacks, maxStacks, stackLabel, decay, duration, modifiers, grants,
 * showOnToken, notes }).
 *
 * The item's sheet lists them (add from the rules list or make a custom one, edit, remove). Its chat cards (the
 * card, or the roll card: the damage roll if it has damage, else the skill mod roll) carry a copy
 * (flags.elaria.applyStatuses) and show an Apply button for each: it applies the status to the card's targets
 * (those marked hit on a skill card; all of them when none are marked yet), or, with no targets, to the tokens
 * you have selected. The hand button applies it to the selected tokens instead. A player applying a status to a
 * unit they don't own asks the GM's client to do it (socket "system.elaria").
 */

const L = k => game.i18n.localize(k);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const SOCKET = "system.elaria";

/** Name, icon and a short line for an entry. */
export function entryInfo(e) {
  const def = MECHANICAL[e?.key] ?? null;
  const stacks = Math.max(1, Number(e?.stacks) || 1);
  const name = def ? L(`ELARIA.Status.name.${e.key}`) : (e?.name || L("ELARIA.Status.customName"));
  const d = { ...(def?.duration ?? { mode: "permanent" }), ...(e?.duration ?? {}) };
  const n = Number(d.value) || 0;
  const duration = d.mode === "turns" ? game.i18n.format(n === 1 ? "ELARIA.Status.left.turn" : "ELARIA.Status.left.turns", { n })
    : d.mode === "rounds" ? game.i18n.format(n === 1 ? "ELARIA.Status.left.round" : "ELARIA.Status.left.rounds", { n })
      : L(`ELARIA.Status.duration.${d.mode}`);
  return {
    name, label: stacks > 1 ? `${name} ×${stacks}` : name, stacks,
    img: def ? statusImg(e.key) : (e?.img || "icons/svg/aura.svg"),
    custom: !def, duration
  };
}

/** The Applies statuses section of an item sheet. */
export function statusAppsContext(item, canEdit) {
  const list = (item.system.statusApps ?? []).map((e, index) => ({ index, ...entryInfo(e) }));
  return { list, canEdit: !!canEdit };
}

const indexOf = target => Number(target.closest("[data-status-index]")?.dataset.statusIndex);

/** Item sheet actions (spread into each item sheet's actions; `this` is the sheet). */
export const ITEM_STATUS_ACTIONS = {
  async addItemStatus() {
    const item = this.document;
    const result = await chooseStatus(game.i18n.format("ELARIA.StatusApp.chooseTitle", { item: item.name }));
    if (result === "custom") return game.elaria.StatusEditor.openForItem(item, null);
    if (!result?.key) return null;
    const list = foundry.utils.deepClone(item.system.statusApps ?? []);
    list.push({ key: result.key, stacks: Math.max(1, Number(result.stacks) || 1) });
    return item.update({ "system.statusApps": list });
  },
  addItemCustomStatus() {
    return game.elaria.StatusEditor.openForItem(this.document, null);
  },
  editItemStatus(event, target) {
    return game.elaria.StatusEditor.openForItem(this.document, indexOf(target));
  },
  removeItemStatus(event, target) {
    const list = foundry.utils.deepClone(this.document.system.statusApps ?? []);
    list.splice(indexOf(target), 1);
    return this.document.update({ "system.statusApps": list });
  }
};

/** A copy of the item's statuses for a chat card's flags (null: none). */
export function statusAppsFor(item) {
  const list = item?.system?.statusApps;
  return list?.length ? foundry.utils.deepClone(list) : null;
}

/* ------------------------------------------------------------------ */
/*  Chat cards                                                          */
/* ------------------------------------------------------------------ */

/** Who sees the Apply buttons: the GM, whoever posted the card, and the owners of the unit that used it. */
function canUse(message) {
  if (game.user.isGM || message.isAuthor) return true;
  const actor = ChatMessage.getSpeakerActor?.(message.speaker);
  return !!actor?.isOwner;
}

/** renderChatMessageHTML: an Apply button per status the card's item applies. */
export function renderStatusApply(message, html) {
  html = html instanceof HTMLElement ? html : html?.[0];
  const apps = message.flags?.elaria?.applyStatuses;
  if (!html || !apps?.length || !canUse(message) || html.querySelector(".status-apply")) return;
  const root = html.querySelector(".roll-card, .chat-card") ?? html.querySelector(".message-content") ?? html;
  const box = document.createElement("div");
  box.className = "status-apply";
  box.innerHTML = `<span class="label">${esc(L("ELARIA.StatusApp.cardLabel"))}</span>`;
  apps.forEach((e, i) => {
    const info = entryInfo(e);
    const row = document.createElement("div");
    row.className = "status-apply-row";
    row.innerHTML = `<button type="button" class="apply-status" data-tooltip="${esc(L("ELARIA.StatusApp.applyHint"))}">`
      + `<img src="${esc(info.img)}" alt=""> ${esc(info.label)}</button>`
      + `<a class="apply-selected" data-tooltip="${esc(L("ELARIA.StatusApp.selectedHint"))}"><i class="fa-solid fa-hand-pointer"></i></a>`;
    row.querySelector(".apply-status").addEventListener("click", ev => { ev.preventDefault(); applyFromCard(message, i, "targets"); });
    row.querySelector(".apply-selected").addEventListener("click", ev => { ev.preventDefault(); applyFromCard(message, i, "selected"); });
    box.append(row);
  });
  root.append(box);
}

/** The card's targets as actors: those marked hit on a skill card (all not marked missed when none are marked). */
function cardTargetActors(message) {
  const f = message.flags?.elaria ?? {};
  let uuids = [];
  if (f.damage?.targets?.length) uuids = f.damage.targets.map(t => t.tokenUuid);
  else if (f.verdict?.targets?.length) {
    const hit = hitTargets(message);
    uuids = (hit?.length ? hit : f.verdict.targets.filter((t, i) => f.verdict.results?.[i] !== false)).map(t => t.uuid);
  }
  return uuids.filter(u => u).map(u => fromUuidSync(u)?.actor).filter(a => a);
}

const selectedActors = () => (canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a);

/** Apply entry i of the card to its targets (or the selected tokens when it has none) or to the selected tokens. */
export async function applyFromCard(message, i, mode = "targets") {
  const entry = message.flags?.elaria?.applyStatuses?.[i];
  if (!entry) return;
  let actors = mode === "targets" ? cardTargetActors(message) : [];
  if (!actors.length) actors = selectedActors();
  actors = [...new Set(actors)];
  if (!actors.length) return ui.notifications.warn(L("ELARIA.StatusApp.noTargets"));
  const done = [];
  for (const actor of actors) {
    if (actor.isOwner) {
      await addStatus(actor, foundry.utils.deepClone(entry));
      done.push(actor.name);
    } else if (game.users.activeGM) {
      game.socket.emit(SOCKET, { action: "status.apply", userId: game.user.id, messageId: message.id, index: i, actorUuid: actor.uuid });
      done.push(actor.name);
    } else ui.notifications.warn(game.i18n.format("ELARIA.StatusApp.needsGM", { name: actor.name }));
  }
  if (done.length) ui.notifications.info(game.i18n.format("ELARIA.StatusApp.applied", { status: entryInfo(entry).label, names: done.join(", ") }));
}

/** ready: the GM's client applies statuses players ask for (only from cards they may use). */
export function initStatusSocket() {
  game.socket.on(SOCKET, async data => {
    if (data?.action !== "status.apply" || !game.users.activeGM?.isSelf) return;
    const user = game.users.get(data.userId);
    const message = game.messages.get(data.messageId);
    const entry = message?.flags?.elaria?.applyStatuses?.[data.index];
    if (!user || !entry) return;
    const speaker = ChatMessage.getSpeakerActor?.(message.speaker);
    const allowed = user.isGM || message.author?.id === user.id || speaker?.testUserPermission(user, "OWNER");
    if (!allowed) return;
    const actor = await fromUuid(data.actorUuid);
    if (actor) await addStatus(actor, foundry.utils.deepClone(entry));
  });
}
