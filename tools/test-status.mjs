/**
 * Status effects: changes, targets, durations and decay (node tools/test-status.mjs).
 * Foundry's globals are stubbed just enough to load the modules.
 */
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 } };
const messages = [];
globalThis.game = {
  i18n: { localize: k => k, format: (k, d) => `${k}:${JSON.stringify(d)}` },
  users: { activeGM: { isSelf: true } },
  settings: { get: () => true }
};
globalThis.ChatMessage = { create: async m => messages.push(m), getSpeaker: () => ({}), getWhisperRecipients: () => [] };
globalThis.foundry = { utils: { escapeHTML: s => s, deepClone: o => JSON.parse(JSON.stringify(o)), getProperty: (o, p) => p.split(".").reduce((x, k) => x?.[k], o) } };
Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));

const { MECHANICAL, emptyFx, modifierTargets, movementAfterStatuses } = await import("../module/status/definitions.mjs");
const { buildChanges, tickStatuses, statusInfo } = await import("../module/status/status.mjs");

let failed = 0;
const check = (name, ok, extra = "") => { if (!ok) { failed++; console.log(`FAIL ${name} ${extra}`); } };
const changes = (key, stacks, modifiers = []) => Object.fromEntries(buildChanges({ key, stacks, modifiers })
  .map(c => [c.key, Number(c.value)]));

// What the rules statuses change
check("chill 2", JSON.stringify(changes("chill", 2)) === JSON.stringify({ "system.fx.sub.mv": -4 }));
check("drunk 3", JSON.stringify(changes("drunk", 3)) === JSON.stringify({ "system.fx.stats.fin": -2, "system.fx.stats.spc": -1, "system.fx.stats.dem": 1 }));
check("drunk 9 is stage 4", changes("drunk", 9)["system.fx.stats.fin"] === -3);
check("fear 1", changes("fear", 1)["system.fx.rolls.all"] === -1);
check("fear 3 stays −2", changes("fear", 3)["system.fx.rolls.all"] === -2);
check("blind", changes("blinded", 1)["system.fx.stats.awa"] === -1);
check("not automated has none", buildChanges({ key: "bleed", stacks: 4 }).length === 0);
// Custom modifiers (per stack), on top of a rules status
const c = changes("custom", 3, [{ key: "stats.str", value: 2, perStack: true }, { key: "res.fire", value: -25 }, { key: "sub.ar", value: 0 }]);
check("custom per stack", c["system.fx.stats.str"] === 6 && c["system.fx.res.fire"] === -25 && !("system.fx.sub.ar" in c), JSON.stringify(c));
check("extra on chill", changes("chill", 1, [{ key: "sub.mv", value: 1 }])["system.fx.sub.mv"] === undefined
  || buildChanges({ key: "chill", stacks: 1, modifiers: [{ key: "sub.mv", value: 1 }] }).length === 2);

// Every target (editor) and every rules change lands on a real fx slot
const fx = emptyFx();
const slot = key => foundry.utils.getProperty(fx, key);
for (const t of modifierTargets()) check(`target ${t.key}`, typeof slot(t.key) === "number");
for (const [key, def] of Object.entries(MECHANICAL)) {
  for (let n = 1; n <= 4; n++) for (const [k] of def.changes?.(n) ?? []) check(`${key} → ${k}`, typeof slot(k) === "number");
  check(`${key} has rules`, !!def.rules && ["yes", "partial", "reminder", "no"].includes(def.auto));
}

// Movement
check("mv", movementAfterStatuses(6, emptyFx()) === 6);
check("mv chill floor", movementAfterStatuses(-2, emptyFx()) === 0);
check("immobilized", movementAfterStatuses(6, { flags: { immobilized: 1, prone: 1 } }) === 0);
check("prone", movementAfterStatuses(7, { flags: { prone: 1 } }) === 1);

// Turn ticking on a pretend actor
function effect(id, status) {
  const e = {
    id, name: id, img: "", description: "", disabled: false, statuses: new Set(),
    flags: { elaria: { status } }, deleted: false,
    async update(u) {
      for (const [k, v] of Object.entries(u)) {
        if (k === "changes") continue;
        const path = k.replace(/^flags\.elaria\.status\./, "").split(".");
        let o = e.flags.elaria.status;
        while (path.length > 1) o = o[path.shift()];
        o[path[0]] = v;
      }
    },
    async delete() { e.deleted = true; actor.effects = actor.effects.filter(x => x !== e); }
  };
  return e;
}
const actor = { name: "Vae", hasPlayerOwner: true, effects: [] };
actor.effects = [
  effect("chill", { key: "chill", stacks: 2, duration: { mode: "permanent" }, appliedKey: "old" }),
  effect("stun", { key: "stun", stacks: 1, duration: { mode: "turns", value: 1, tick: "end" }, appliedKey: "old" }),
  effect("fresh", { key: "stun", stacks: 1, duration: { mode: "turns", value: 1, tick: "end" }, appliedKey: "now" }),
  effect("start", { key: "custom", stacks: 1, maxStacks: 1, duration: { mode: "turns", value: 2, tick: "start" }, appliedKey: "old" }),
  effect("fear", { key: "fear", stacks: 1, duration: { mode: "permanent" }, appliedKey: "old" })
];
const combatant = { actor };
await tickStatuses(combatant, "end", "now");
const left = Object.fromEntries(actor.effects.map(e => [e.id, statusInfo(e)]));
check("chill decays", left.chill?.stacks === 1, JSON.stringify(left.chill?.stacks));
check("stun ends", !left.stun);
check("applied this turn kept", left.fresh?.duration.value === 1);
check("start-tick untouched at end", left.start?.duration.value === 2);
check("fear 1 decays away", !left.fear);
check("one chat card", messages.length === 1);
await tickStatuses(combatant, "start", "next");
const left2 = Object.fromEntries(actor.effects.map(e => [e.id, statusInfo(e)]));
check("start tick", left2.start?.duration.value === 1);
check("fresh untouched at start", left2.fresh?.duration.value === 1);

console.log(failed ? `${failed} check(s) failed` : "All status checks passed");
process.exit(failed ? 1 : 0);
