import { MECHANICAL, RESIST_RULE } from "./definitions.mjs";
import { CURES, actorStatuses, addStatus, cureStatuses, durationText, modifierSummary, removeStatus, setStacks, statusInfo } from "./status.mjs";

/**
 * The Status tab (character sheets after Bio, monster sheets after Notes), the "Add status" picker and posting a
 * status to chat. The sheets spread STATUS_ACTIONS into their actions and call statusTabContext for the tab.
 */

const L = k => game.i18n.localize(k);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** How far each mechanical status is automated: label and class (the "no" one is red). */
export const AUTO_LABELS = {
  yes: null,
  partial: { label: "ELARIA.Status.auto.partial", cls: "partial" },
  reminder: { label: "ELARIA.Status.auto.reminder", cls: "reminder" },
  no: { label: "ELARIA.Status.auto.no", cls: "no" }
};

const stackWord = (label, n) => L(`ELARIA.Status.stackLabel.${label}${n === 1 ? "" : "s"}`);

/** Context for templates/actor/tab-status.hbs. */
export async function statusTabContext(actor, sheet) {
  const enrich = html => foundry.applications.ux.TextEditor.implementation.enrichHTML(html ?? "", { relativeTo: actor, secrets: actor.isOwner });
  const statuses = [];
  for (const info of actorStatuses(actor)) {
    const auto = info.custom ? null : AUTO_LABELS[info.auto];
    statuses.push({
      id: info.id, name: info.name, img: info.img, custom: info.custom, disabled: info.disabled,
      stacking: info.stacking, stacks: info.stacks,
      stackText: info.stacking ? `${stackWord(info.stackLabel, 1)} ${info.stacks}${info.maxStacks ? ` / ${info.maxStacks}` : ""}` : "",
      canAdd: info.stacking && (!info.maxStacks || info.stacks < info.maxStacks),
      decay: info.decay,
      durationText: durationText(info),
      summary: modifierSummary(info),
      auto: auto ? { label: L(auto.label), cls: auto.cls } : null,
      pending: info.pending,
      rules: info.rules,
      descriptionHTML: info.custom ? await enrich(info.description) : "",
      notes: info.notes,
      grants: Object.entries(info.granted ?? {}).filter(([, n]) => n)
        .map(([k, n]) => `+${n} ${L(`ELARIA.Resource.${k}`)} ${L("ELARIA.Status.temp")}`).join(", ")
    });
  }
  // Other Active Effects (from items, modules …): listed so they can be seen and switched off.
  const others = actor.effects.filter(e => !statusInfo(e)).map(e => ({ id: e.id, name: e.name, img: e.img, disabled: e.disabled }));
  const keys = new Set(statuses.map(s => s.key));
  const cures = Object.entries(CURES).filter(([, list]) => list.some(k => keys.has(k)))
    .map(([kind, list]) => ({ kind, label: L(`ELARIA.Status.cure.${kind}`),
      hint: game.i18n.format("ELARIA.Status.cure.hint", { names: list.map(k => L(`ELARIA.Status.name.${k}`)).join(", ") }) }));
  // Characters: their mood (sets the burst gauge maximum), changeable here as well as on the Bio tab.
  const burst = actor.system.conditions?.burst;
  const mood = burst && CONFIG.ELARIA?.moods ? {
    value: burst.mood,
    choices: Object.fromEntries(Object.entries(CONFIG.ELARIA.moods)
      .map(([m, max]) => [m, game.i18n.format("ELARIA.Burst.moodOption", { mood: m, max })]))
  } : null;
  return { statuses, others, cures, mood, canEdit: sheet?.isEditable ?? actor.isOwner, resistRule: RESIST_RULE };
}

/** Sheet actions (this = the sheet). */
export const STATUS_ACTIONS = {
  addStatus(event) {
    return pickStatus(this.document);
  },
  cureStatus(event, target) {
    return cureStatuses(this.document, target.dataset.cure);
  },
  addCustomStatus(event) {
    return game.elaria.StatusEditor.open(this.document, null);
  },
  editStatus(event, target) {
    const id = target.closest("[data-effect-id]")?.dataset.effectId;
    return game.elaria.StatusEditor.open(this.document, id);
  },
  removeStatus(event, target) {
    const effect = this.document.effects.get(target.closest("[data-effect-id]")?.dataset.effectId);
    return removeStatus(effect);
  },
  stackUp(event, target) {
    const effect = this.document.effects.get(target.closest("[data-effect-id]")?.dataset.effectId);
    const info = statusInfo(effect);
    return info && setStacks(effect, info.stacks + 1);
  },
  stackDown(event, target) {
    const effect = this.document.effects.get(target.closest("[data-effect-id]")?.dataset.effectId);
    const info = statusInfo(effect);
    return info && setStacks(effect, info.stacks - 1);
  },
  toggleStatus(event, target) {
    const effect = this.document.effects.get(target.closest("[data-effect-id]")?.dataset.effectId);
    return effect?.update({ disabled: !effect.disabled });
  },
  postStatus(event, target) {
    const effect = this.document.effects.get(target.closest("[data-effect-id]")?.dataset.effectId);
    return postStatus(this.document, effect);
  },
  toggleStatusRules(event, target) {
    target.closest(".status-item")?.classList.toggle("open");
  }
};

/** "Add a status" to an actor: the mechanical ones (with how far each is automated), or a custom one. */
export async function pickStatus(actor) {
  const result = await chooseStatus(game.i18n.format("ELARIA.Status.addTitle", { name: actor.name }));
  if (result === "custom") {
    try { return await game.elaria.StatusEditor.open(actor, null); }
    catch (err) { console.error("Elaria | status editor", err); ui.notifications.error(`Elaria: the status editor couldn't open (${err.message}).`); return null; }
  }
  if (result?.key) return addStatus(actor, { key: result.key, stacks: result.stacks });
  return null;
}

/** The status list window: resolves to { key, stacks }, "custom" (Custom status… pressed) or null. */
export async function chooseStatus(title) {
  const groups = { dot: [], status: [] };
  for (const [key, def] of Object.entries(MECHANICAL)) {
    const auto = AUTO_LABELS[def.auto];
    const row = `
      <button type="button" class="status-choice" data-key="${key}" data-search="${esc(L(`ELARIA.Status.name.${key}`).toLowerCase())}">
        <img src="${esc(CONFIG.statusEffects.find(s => s.id === key)?.img ?? "icons/svg/aura.svg")}" alt="">
        <span class="text"><b>${esc(L(`ELARIA.Status.name.${key}`))}</b>
          ${auto ? `<span class="auto ${auto.cls}">${esc(L(auto.label))}</span>` : ""}
          <small>${esc(def.rules)}</small></span>
      </button>`;
    (def.kind === "status" && !["chill", "scorch", "frozen"].includes(key) ? groups.status : groups.dot).push(row);
  }
  const content = `
    <div class="status-pick-top">
      <input type="search" class="status-search" placeholder="${esc(L("ELARIA.Status.search"))}">
      <label>${L("ELARIA.Status.addStacks")} <input type="number" name="stacks" value="1" min="1" step="1"></label>
    </div>
    <div class="status-choices">
      <h4>${L("ELARIA.Status.group.dots")}</h4>${groups.dot.join("")}
      <h4>${L("ELARIA.Status.group.effects")}</h4>${groups.status.join("")}
    </div>
    <p class="hint">${esc(RESIST_RULE)}</p>`;
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title, icon: "fa-solid fa-hourglass-half" },
    classes: ["elaria", "status-pick-dialog"],
    position: { width: 520 },
    content: content + `<input type="hidden" name="key" value="">`,
    buttons: [
      // Pressed for the row that was clicked (the button itself is hidden).
      { action: "pick", label: "pick", callback: (event, button) => ({ key: button.form.elements.key.value,
        stacks: Number(button.form.elements.stacks.value) || 1 }) },
      { action: "custom", label: L("ELARIA.Status.custom"), icon: "fa-solid fa-sliders" },
      { action: "cancel", label: L("Cancel"), icon: "fa-solid fa-xmark" }
    ],
    render: (event, dialog) => {
      const root = dialog.element ?? dialog;
      const search = root.querySelector(".status-search");
      search?.addEventListener("input", () => {
        const q = search.value.trim().toLowerCase();
        for (const b of root.querySelectorAll(".status-choice")) b.hidden = !!q && !b.dataset.search.includes(q);
      });
      // Enter in the search box shouldn't press a button.
      search?.addEventListener("keydown", ev => { if (ev.key === "Enter") ev.preventDefault(); });
      for (const b of root.querySelectorAll(".status-choice")) {
        b.addEventListener("click", ev => {
          ev.preventDefault();
          root.querySelector("input[name=key]").value = b.dataset.key;
          root.querySelector('button[data-action="pick"]')?.click();
        });
      }
    },
    rejectClose: false
  });
  return result ?? null;
}

/** A status to chat: name, stacks, duration, what it does. */
export async function postStatus(actor, effect) {
  const info = statusInfo(effect);
  if (!info) return;
  const text = info.custom
    ? await foundry.applications.ux.TextEditor.implementation.enrichHTML(info.description, { relativeTo: actor })
    : `<p>${esc(info.rules)}</p>`;
  const summary = modifierSummary(info);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="elaria chat-card status-card"><header><img src="${esc(info.img)}" alt=""><h3>${esc(info.name)}`
      + `${info.stacking ? ` <small>${esc(stackWord(info.stackLabel, 1))} ${info.stacks}</small>` : ""}</h3></header>`
      + `<p class="meta">${esc(durationText(info))}${summary.length ? ` · ${esc(summary.join(", "))}` : ""}</p>`
      + `<div class="details">${text}${info.notes ? `<p><em>${esc(info.notes)}</em></p>` : ""}</div></div>`,
    ...(actor.hasPlayerOwner ? {} : { whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id) })
  });
}
