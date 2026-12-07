import { ITEM_STATUS_ACTIONS, statusAppsContext } from "../status/item-statuses.mjs";
import { ELARIA } from "../config.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;
const localized = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, game.i18n.localize(v)]));

/** Gear sheet: a read-only card with an edit button, like masteries. */
export class ElariaGearSheet extends HandlebarsApplicationMixin(ItemSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["elaria", "sheet", "item", "mastery", "gear"],
    position: { width: 540, height: 620 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      ...ITEM_STATUS_ACTIONS,
      toggleEdit: ElariaGearSheet.#onToggleEdit,
      postToChat: ElariaGearSheet.#onPostToChat,
      rollDamage: ElariaGearSheet.#onUse
    }
  };

  static PARTS = {
    body: { template: "systems/elaria/templates/item/gear.hbs", scrollable: [""] }
  };

  #editMode = false;

  get editMode() {
    return this.#editMode && this.isEditable;
  }

  set editMode(value) {
    this.#editMode = !!value;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.document;
    const s = item.system;
    const L = k => game.i18n.localize(k);
    const enrich = h => foundry.applications.ux.TextEditor.implementation.enrichHTML(h ?? "", { relativeTo: item, secrets: item.isOwner });
    Object.assign(context, {
      item, system: s,
      editing: this.editMode,
      statusApps: statusAppsContext(item, this.editMode),
      owned: !!item.actor,
      kindLabel: L(ELARIA.gearKinds[s.kind] ?? s.kind),
      kinds: localized(ELARIA.gearKinds),
      locations: localized(ELARIA.gearLocations),
      locationLabel: L(ELARIA.gearLocations[s.location] ?? s.location),
      canRoll: item.hasDamage,
      // Weapons: which stat the attack's skill mod uses ("" = Fin melee / Pre ranged, from the tags).
      attackStatChoices: {
        "": game.i18n.format("ELARIA.Gear.attackStatAuto", { stat: autoAttackStat(s) }),
        ...Object.fromEntries(Object.entries(ELARIA.stats).map(([k, v]) => [k, L(v.label)])),
        none: L("ELARIA.Gear.attackStatNone")
      },
      statBlocks: [
        [L("ELARIA.Gear.baseAttack"), s.baseAttack.raw],
        [L("ELARIA.Gear.damageType"), s.damageType],
        ["AAR", s.armourRating],
        [L("ELARIA.Gear.weight"), s.weight],
        [L("ELARIA.Gear.affinity"), s.affinity],
        [L("ELARIA.Gear.equipLoad"), s.equipLoad],
        [L("ELARIA.Gear.breakpoint"), s.breakpoint]
      ].filter(([, v]) => v !== null && v !== "" && v !== undefined).map(([label, value]) => ({ label, value })),
      tagsText: s.tags.join(", "),
      effectsHTML: await enrich(s.effects),
      descriptionHTML: await enrich(s.description)
    });
    return context;
  }

  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    if (typeof data.tagsText === "string") {
      foundry.utils.setProperty(data, "system.tags", data.tagsText.split(",").map(t => t.trim()).filter(t => t));
    }
    delete data.tagsText;
    return data;
  }

  static #onToggleEdit() {
    this.#editMode = !this.#editMode;
    return this.render();
  }

  static #onPostToChat() {
    return this.document.toChat({ spend: !this.document.canRoll });
  }

  static #onUse() {
    return this.document.use();
  }
}

/** What "Auto" picks for this weapon: Fin (melee), Pre (ranged / thrown), or Fin or Pre (both). */
function autoAttackStat(system) {
  const tags = (system.tags ?? []).map(t => String(t).toLowerCase());
  const ranged = tags.some(t => /\branged?\b|throw/.test(t));
  const melee = tags.some(t => /\bmelee\b/.test(t));
  if (ranged && melee) return game.i18n.localize("ELARIA.Gear.skillBoth");
  return ranged ? "Pre" : "Fin";
}
