import { DURATION_MODES, GRANT_RESOURCES, MECHANICAL, TARGET_GROUPS, TICK_WHEN, modifierTargets } from "./definitions.mjs";
import { addStatus, statusImg, statusInfo, updateStatus } from "./status.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const L = k => game.i18n.localize(k);

/**
 * Making a custom status, or changing one on an actor (custom or mechanical).
 *
 * A custom status has a name, icon and description; it can stack (with a maximum, a word for its stacks and stacks
 * lost each turn); a duration (until removed, a number of the unit's turns, counted at the start or end of the turn,
 * a number of rounds, until the combat ends or until a long rest); any number of modifiers, each adding to one
 * number on the sheet (rolls, stats, defences, combat numbers, carrying, maximum HP / MP / FTG, resistances,
 * mastery output), optionally for each stack; and temporary HP / MP / FTG given when it's applied (optionally lost
 * when it ends). A mechanical status keeps its rules and name; its stacks, duration, notes and extra modifiers can
 * be changed.
 */
export class ElariaStatusEditor extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    classes: ["elaria", "status-editor"],
    tag: "form",
    position: { width: 560, height: "auto" },
    window: { icon: "fa-solid fa-sliders", resizable: true },
    form: { handler: ElariaStatusEditor.#onSubmit, submitOnChange: false, closeOnSubmit: true },
    actions: {
      addModifier: ElariaStatusEditor.#onAddModifier,
      removeModifier: ElariaStatusEditor.#onRemoveModifier,
      pickIcon: ElariaStatusEditor.#onPickIcon
    }
  };

  static PARTS = {
    form: { template: "systems/elaria/templates/apps/status-editor.hbs", scrollable: [""] },
    footer: { template: "systems/elaria/templates/apps/status-editor-footer.hbs" }
  };

  /** Open for a new custom status (effectId null) or an existing status. */
  static open(actor, effectId = null) {
    if (!actor) return null;
    return new this({ actor, effectId }).render({ force: true });
  }

  /**
   * Open for a status a mastery / ability / weapon applies (item.system.statusApps[index]; index null: a new
   * custom one). Saving changes the item's list, not an actor.
   */
  static openForItem(item, index = null) {
    if (!item) return null;
    return new this({ item, index }).render({ force: true });
  }

  /** @type {Item|null} */
  item = null;
  /** @type {number|null} */
  index = null;

  /** @type {Actor} */
  actor;
  /** @type {string|null} */
  effectId;
  /** What's being edited (kept between re-renders, e.g. adding a modifier row). */
  #state;

  constructor({ actor = null, effectId = null, item = null, index = null, ...options } = {}) {
    super(options);
    this.actor = actor;
    this.effectId = effectId;
    this.item = item;
    this.index = Number.isInteger(index) ? index : null;
    const entry = item && this.index !== null ? item.system.statusApps?.[this.index] : null;
    const info = this.effectId ? statusInfo(this.actor.effects.get(this.effectId)) : null;
    this.#state = entry ? stateFromEntry(entry) : info ? {
      key: info.key, name: info.name, img: info.img, description: info.description, notes: info.notes,
      stacks: info.stacks, maxStacks: info.custom ? info.maxStacks : null, stackLabel: info.stackLabel, amount: info.amount,
      decay: info.custom ? info.decay : Number(info.effect.flags.elaria.status.decay) || 0,
      duration: { mode: "permanent", value: 1, tick: "end", ...info.duration },
      modifiers: info.modifiers.map(m => ({ ...m })),
      grants: { ...info.grants },
      showOnToken: info.custom ? info.effect.statuses.size > 0 : true
    } : {
      key: "custom", name: "", img: "icons/svg/aura.svg", description: "", notes: "",
      stacks: 1, maxStacks: 1, stackLabel: "stack", decay: 0,
      duration: { mode: "turns", value: 3, tick: "end" },
      modifiers: [{ key: "rolls.all", value: 0, perStack: false }],
      grants: { hp: 0, mp: 0, ftg: 0, loseOnEnd: true },
      showOnToken: true
    };
  }

  get title() {
    if (this.item) return game.i18n.format("ELARIA.Status.itemTitle", { item: this.item.name });
    return this.effectId
      ? game.i18n.format("ELARIA.Status.editTitle", { name: this.#state.name, actor: this.actor.name })
      : game.i18n.format("ELARIA.Status.newTitle", { actor: this.actor.name });
  }

  async _prepareContext() {
    const st = this.#state;
    const def = MECHANICAL[st.key] ?? null;
    const type = this.actor?.type ?? null;                // an item's status: every target (any actor type)
    const targets = modifierTargets().filter(t => !type || t.types.includes(type));
    const groups = Object.entries(TARGET_GROUPS).map(([g, label]) => ({ label: L(label), targets: targets.filter(t => t.group === g) }))
      .filter(g => g.targets.length);
    return {
      st, def, isNew: this.item ? this.index === null : !this.effectId, custom: !def, forItem: !!this.item,
      rules: def?.rules ?? "",
      stacking: def ? !!def.stacks : true,
      maxStacksFixed: def?.stacks?.max ?? null,
      stackLabels: { stack: L("ELARIA.Status.stackLabel.stack"), tier: L("ELARIA.Status.stackLabel.tier"), stage: L("ELARIA.Status.stackLabel.stage") },
      durationModes: Object.fromEntries(Object.entries(DURATION_MODES).map(([k, v]) => [k, L(v)])),
      tickWhen: Object.fromEntries(Object.entries(TICK_WHEN).map(([k, v]) => [k, L(v)])),
      showValue: ["turns", "rounds"].includes(st.duration.mode),
      showTick: st.duration.mode === "turns",
      modifiers: st.modifiers.map((m, i) => ({
        ...m, index: i,
        groups: groups.map(g => ({ label: g.label, options: g.targets.map(t => ({ key: t.key, label: t.label, selected: t.key === m.key })) }))
      })),
      grantList: GRANT_RESOURCES.filter(k => !this.actor || this.actor.system.resources?.[k])
        .map(k => ({ key: k, label: L(`ELARIA.Resource.${k}`), value: Number(st.grants?.[k]) || 0 })),
      loseOnEnd: st.grants?.loseOnEnd !== false,
      grantsLocked: !!this.effectId,
      buttons: [{ type: "submit", icon: "fa-solid fa-check", label: this.effectId ? "ELARIA.Status.save" : "ELARIA.Status.create" }]
    };
  }

  /** Re-render when the duration mode changes (shows / hides its fields), keeping what was typed. */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelector("[name='duration.mode']")?.addEventListener("change", () => {
      this.#readForm();
      this.render();
    });
  }

  /** Copy the form into the state (before re-rendering or saving). */
  #readForm() {
    const form = this.element.tagName === "FORM" ? this.element : this.element.querySelector("form");
    if (!form) return;
    const data = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(form).object);
    const st = this.#state;
    for (const k of ["name", "img", "description", "notes", "stackLabel", "amount"]) if (data[k] !== undefined) st[k] = data[k];
    for (const k of ["stacks", "maxStacks", "decay"]) if (data[k] !== undefined && data[k] !== null) st[k] = Number(data[k]) || 0;
    if (data.showOnToken !== undefined) st.showOnToken = !!data.showOnToken;
    if (data.duration) st.duration = { ...st.duration, ...data.duration, value: Number(data.duration.value ?? st.duration.value) || 0 };
    const mods = data.mod ? Object.entries(data.mod).sort(([a], [b]) => a - b).map(([, m]) => ({
      key: m.key, value: Number(m.value) || 0, perStack: !!m.perStack })) : [];
    st.modifiers = mods;
    if (data.grants) st.grants = { ...st.grants, ...Object.fromEntries(GRANT_RESOURCES.map(k => [k, Number(data.grants[k]) || 0])),
      loseOnEnd: !!data.grants.loseOnEnd };
  }

  static #onAddModifier() {
    this.#readForm();
    this.#state.modifiers.push({ key: "rolls.all", value: 0, perStack: false });
    this.render();
  }

  static #onRemoveModifier(event, target) {
    this.#readForm();
    this.#state.modifiers.splice(Number(target.dataset.index), 1);
    this.render();
  }

  static async #onPickIcon() {
    this.#readForm();
    const FP = foundry.applications.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    const picker = new FP({ type: "image", current: this.#state.img, callback: path => {
      this.#state.img = path;
      this.render();
    } });
    return picker.render?.(true) ?? picker.browse?.();
  }

  static async #onSubmit() {
    this.#readForm();
    const st = this.#state;
    const modifiers = st.modifiers.filter(m => m.key && m.value);
    const duration = { mode: st.duration.mode, value: Math.max(1, Number(st.duration.value) || 1), tick: st.duration.tick ?? "end" };
    if (!["turns", "rounds"].includes(duration.mode)) duration.value = 0;
    const custom = !MECHANICAL[st.key];
    if (custom && !String(st.name ?? "").trim()) {
      ui.notifications.warn(L("ELARIA.Status.needName"));
      throw new Error("A custom status needs a name");
    }
    if (this.item) {
      const def = MECHANICAL[st.key];
      const entry = custom ? {
        key: "custom", name: st.name.trim(), img: st.img, description: st.description, notes: st.notes,
        stacks: Math.max(1, Number(st.stacks) || 1), maxStacks: Number(st.maxStacks) || 0, stackLabel: st.stackLabel,
        decay: Number(st.decay) || 0, duration, modifiers, grants: st.grants, showOnToken: st.showOnToken
      } : {
        key: st.key, stacks: Math.max(1, Number(st.stacks) || 1), duration, modifiers, notes: st.notes,
        ...(def?.amount ? { amount: String(st.amount ?? "").trim() || def.amount } : {})
      };
      const list = foundry.utils.deepClone(this.item.system.statusApps ?? []);
      if (this.index === null || this.index >= list.length) list.push(entry);
      else list[this.index] = entry;
      return this.item.update({ "system.statusApps": list });
    }
    if (this.effectId) {
      const effect = this.actor.effects.get(this.effectId);
      if (!effect) return;
      return updateStatus(effect, {
        ...(custom ? { name: st.name.trim(), img: st.img, description: st.description, showOnToken: st.showOnToken } : {}),
        flags: {
          stacks: st.stacks, decay: st.decay, duration, modifiers, notes: st.notes,
          ...(MECHANICAL[st.key]?.amount ? { amount: String(st.amount ?? "").trim() || MECHANICAL[st.key].amount } : {}),
          ...(custom ? { maxStacks: st.maxStacks, stackLabel: st.stackLabel } : {})
        }
      });
    }
    return addStatus(this.actor, {
      key: "custom", name: st.name.trim(), img: st.img, description: st.description, notes: st.notes,
      stacks: st.stacks, maxStacks: st.maxStacks, stackLabel: st.stackLabel, decay: st.decay,
      duration, modifiers, grants: st.grants, showOnToken: st.showOnToken
    });
  }
}

/** Editor state from a status an item applies (see ElariaStatusEditor.openForItem). */
function stateFromEntry(e) {
  const def = MECHANICAL[e.key] ?? null;
  return {
    key: def ? e.key : "custom",
    name: def ? game.i18n.localize(`ELARIA.Status.name.${e.key}`) : (e.name ?? ""),
    img: def ? statusImg(e.key) : (e.img || "icons/svg/aura.svg"),
    description: e.description ?? "", notes: e.notes ?? "",
    stacks: Math.max(1, Number(e.stacks) || 1),
    maxStacks: def ? null : Number(e.maxStacks ?? 1) || 0,
    stackLabel: e.stackLabel ?? "stack",
    decay: Number(e.decay) || 0,
    duration: { mode: "permanent", value: 1, tick: "end", ...(def?.duration ?? {}), ...(e.duration ?? {}) },
    modifiers: (e.modifiers ?? []).map(m => ({ ...m })),
    grants: { hp: 0, mp: 0, ftg: 0, loseOnEnd: true, ...(e.grants ?? {}) },
    showOnToken: e.showOnToken !== false,
    amount: e.amount ?? def?.amount ?? ""
  };
}
