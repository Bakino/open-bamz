import { test } from "node:test";
import assert from "node:assert/strict";
import { injectBamz } from "../core/htmlInjector.js";

test("injecte le script runtime après <body>", async () => {
  const out = await injectBamz("<html><body>hi</body></html>", {
    pluginLibs: [], loggedIn: false,
  });
  assert.match(out, /window\.BAMZ_PLUGINS/);
  assert.match(out, /window\.BAMZ_LOADED\s*=\s*true/);
  // le style opacity transitoire est appliqué au body
  assert.match(out, /opacity:\s*0/);
});

test("charge les libs de plugins dans window.BAMZ_PLUGINS", async () => {
  const out = await injectBamz("<body></body>", {
    pluginLibs: [{ name: "ag-grid", lib: "grid.mjs" }], loggedIn: true,
  });
  assert.match(out, /window\.BAMZ_PLUGINS\["ag-grid"\]/);
  assert.match(out, /\/ag-grid\/grid\.mjs/);
  assert.match(out, /window\.LOGGED_BAMZ_USER\s*=\s*true/);
});

test("retourne le HTML tel quel si pas de <body>", async () => {
  const src = "<div>no body here</div>";
  const out = await injectBamz(src, { pluginLibs: [], loggedIn: false });
  assert.equal(out, src);
});
