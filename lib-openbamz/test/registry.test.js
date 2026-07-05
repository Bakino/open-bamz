import { test } from "node:test";
import assert from "node:assert/strict";
import { createRegistry } from "../core/registry.js";

test("use enregistre et list renvoie dans l'ordre d'insertion", () => {
  const r = createRegistry();
  r.use({ name: "a" }, { x: 1 });
  r.use({ name: "b" });
  const entries = r.list();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].plugin.name, "a");
  assert.deepEqual(entries[0].options, { x: 1 });
  assert.deepEqual(entries[1].options, {});
});

test("use rejette un plugin sans name", () => {
  const r = createRegistry();
  assert.throws(() => r.use({}), /name/);
});

test("use rejette un name dupliqué", () => {
  const r = createRegistry();
  r.use({ name: "a" });
  assert.throws(() => r.use({ name: "a" }), /a/);
});

test("resolveOrder trie selon depends", () => {
  const r = createRegistry();
  r.use({ name: "grid", depends: ["db"] });
  r.use({ name: "db" });
  const ordered = r.resolveOrder().map((e) => e.plugin.name);
  assert.deepEqual(ordered, ["db", "grid"]);
});

test("resolveOrder ignore une dépendance absente", () => {
  const r = createRegistry();
  r.use({ name: "solo", depends: ["absent"] });
  const ordered = r.resolveOrder().map((e) => e.plugin.name);
  assert.deepEqual(ordered, ["solo"]);
});

test("resolveOrder détecte un cycle", () => {
  const r = createRegistry();
  r.use({ name: "a", depends: ["b"] });
  r.use({ name: "b", depends: ["a"] });
  assert.throws(() => r.resolveOrder(), /circulaire|cycle/i);
});
