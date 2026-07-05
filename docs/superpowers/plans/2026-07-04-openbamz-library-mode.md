# Open BamZ — Mode librairie — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Créer un nouveau package `lib-openbamz/` qu'un projet hôte importe pour transformer son app Express en app Open BamZ (1 projet = 1 app), sans modifier le serveur historique `src/`.

**Architecture:** Une factory `createBamz(config)` détient un registre de plugins alimenté impérativement par `use()`. `init()` prépare la base unique fournie par l'hôte, exécute le cycle de vie des plugins, construit une instance PostGraphile unique et démarre le worker. `mount(app, { server })` monte les routes sur l'Express de l'hôte. Les modules du cœur sont réécrits en ESM, découplés de `process.env`, en s'inspirant de la logique existante (`src/database/graphql.js`, `src/database/graphileConfig.js`, `src/pluginManager.js`, `src/utils.js`, `src/websocket.js`).

**Tech Stack:** Node.js 24 (ESM), Express 5, PostgreSQL, PostGraphile v5 (`grafserv`/`grafast`), `graphile-worker`, `socket.io`, LiquidJS. Tests via le runner intégré `node:test` + `node:assert/strict`.

## Global Constraints

- Le dossier `src/` (serveur historique) **ne doit jamais être modifié** par ce plan.
- Le nouveau code vit **exclusivement** dans `lib-openbamz/`.
- Le cœur **ne lit aucune variable `process.env`** pour sa configuration métier (DB, chemins) : tout vient de la config passée à `createBamz`. (Les tests d'intégration peuvent lire `TEST_DATABASE_URL`.)
- Module system : **ESM** (`"type": "module"`) dans `lib-openbamz/`.
- Modèle : **1 projet = 1 app**. Aucun code multi-tenant (pas de `appName`, pas de scan de dossiers, pas de base main, pas de résolution hostname).
- Les dépendances runtime (`express`, `pg`, `postgraphile`, `grafast`, `graphile-worker`, `socket.io`, `liquidjs`, `winston`) sont déjà présentes dans le `node_modules` racine et se résolvent depuis là.
- Tests dépendant d'une base Postgres : **skippés** si `process.env.TEST_DATABASE_URL` est absent (jamais d'échec faute d'infra).
- Spec de référence : `docs/superpowers/specs/2026-07-04-openbamz-library-mode-design.md`.

---

## File Structure

```
lib-openbamz/
  package.json            "type": module, name openbamz-lib, main index.js
  index.js                createBamz : factory + use/init/mount/close/runTask
  core/config.js          normalizeConfig, buildConnectionString
  core/registry.js        createRegistry : use / list / resolveOrder (tri topologique)
  core/graphilePreset.js  buildAppPreset : preset PostGraphile mono-app
  core/database.js        initSchemas, buildGraphql, runGraphql
  core/worker.js          startWorker, makeRunTask
  core/websocket.js       attachWebsocket, getIo
  core/htmlInjector.js    injectBamz (pure) + htmlInjectorMiddleware
  client/                 copie de src/lib-client (bamz-lib), servie par mount
  test/
    helpers/db.js         helper de connexion de test (skip si pas de TEST_DATABASE_URL)
    config.test.js
    registry.test.js
    htmlInjector.test.js
    graphilePreset.test.js
    database.test.js       (intégration)
    worker.test.js         (intégration)
    websocket.test.js
    integration.test.js    (intégration : createBamz + mount bout-en-bout)
  README.md
```

**Contrat plugin consommé par le registre et `init()`** (forme figée par la spec §8) :

```js
{
  name: "mon-plugin",              // requis, string unique
  depends: ["autre-plugin"],       // optionnel, string[]
  async prepareDatabase({ db, logger }) {},        // optionnel
  async init({ db, graphql, logger, identity }) {  // optionnel
    return {
      router,          // Express router, monté sous /<name>/
      graphqlSchemas,  // string | string[] : schémas Postgres à exposer
      frontEndLib,     // string | string[] : chemins ESM chargés dans window.BAMZ_PLUGINS
      menu,            // objet(s) d'entrée de menu
      cors,            // string[] d'en-têtes CORS additionnels
      tasks,           // { [taskName]: (payload, helpers) => {} }
    };
  },
}
```

**Signatures inter-tâches (source de vérité des types) :**

- `core/config.js` — `normalizeConfig(config) → { pool, connectionString, identity, logger, schemas, graphqlPath }` ; `buildConnectionString(db) → string`.
- `core/registry.js` — `createRegistry() → { use(plugin, options), list(), resolveOrder() }` ; une entrée = `{ plugin, options }` ; `resolveOrder()` renvoie les entrées triées par dépendances (throw si `name` manquant ou cycle).
- `core/graphilePreset.js` — `buildAppPreset({ connectionString, schemas, graphqlPath, identity }) → presetObject`.
- `core/database.js` — `initSchemas(pool) → Promise<void>` ; `buildGraphql(preset) → Promise<{ pgl, serv, handler }>` ; `runGraphql(pgl, query, { role } = {}) → Promise<data>`.
- `core/worker.js` — `startWorker({ connectionString, taskList }) → Promise<{ runner, addJob }>` ; `makeRunTask(runner) → (name, payload) => Promise<void>`.
- `core/websocket.js` — `attachWebsocket(server) → io` ; `getIo() → io | null`.
- `core/htmlInjector.js` — `injectBamz(src, { pluginLibs, loggedIn }) → Promise<string>` ; `htmlInjectorMiddleware(getState) → expressMiddleware`.
- `index.js` — `createBamz(config) → { use(plugin, options), init(), mount(app, { server }), close(), runTask(name, payload), graphql: { run(query, opts) }, db: { pool } }`.

---

## Task 1: Scaffolding du package et du runner de test

**Files:**
- Create: `lib-openbamz/package.json`
- Create: `lib-openbamz/test/smoke.test.js`
- Modify: `package.json` (racine) — ajouter un script `test`

**Interfaces:**
- Consumes: rien.
- Produces: le package ESM `lib-openbamz` et la commande `npm test` exécutant `node --test` sur `lib-openbamz/test`.

- [ ] **Step 1: Créer `lib-openbamz/package.json`**

```json
{
  "name": "openbamz-lib",
  "version": "0.1.0",
  "description": "Open BamZ en mode librairie (1 projet = 1 app)",
  "type": "module",
  "main": "index.js",
  "license": "MIT"
}
```

- [ ] **Step 2: Écrire un test de fumée** dans `lib-openbamz/test/smoke.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";

test("le runner de test fonctionne", () => {
  assert.equal(1 + 1, 2);
});
```

- [ ] **Step 3: Ajouter le script `test` à la racine.** Dans `package.json` (racine), à l'intérieur de `"scripts"`, ajouter la ligne :

```json
        "test": "node --test lib-openbamz/test/"
```

- [ ] **Step 4: Lancer le test et vérifier qu'il passe**

Run: `npm test`
Expected: PASS — « tests 1 », « pass 1 », « fail 0 ».

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/package.json lib-openbamz/test/smoke.test.js package.json
git commit -m "chore(lib): scaffolding package librairie + runner node:test"
```

---

## Task 2: Normalisation de la configuration

**Files:**
- Create: `lib-openbamz/core/config.js`
- Test: `lib-openbamz/test/config.test.js`

**Interfaces:**
- Consumes: rien.
- Produces: `normalizeConfig(config) → { pool, connectionString, identity, logger, schemas, graphqlPath }` ; `buildConnectionString(db) → string`.

Notes : `db` peut être un `pg.Pool` (présence d'une méthode `.connect`) ou un objet `{ host, port, user, password, database }`. Si `db` est un objet, on construit un `Pool` et une `connectionString`. Si `db` est déjà un Pool, on tente de reconstruire la `connectionString` depuis `pool.options`.

- [ ] **Step 1: Écrire le test d'échec** dans `lib-openbamz/test/config.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig, buildConnectionString } from "../core/config.js";

test("buildConnectionString assemble une URL postgres", () => {
  const url = buildConnectionString({
    host: "localhost", port: 5432, user: "u", password: "p", database: "d",
  });
  assert.equal(url, "postgres://u:p@localhost:5432/d");
});

test("normalizeConfig applique les valeurs par défaut", () => {
  const cfg = normalizeConfig({
    db: { host: "h", port: 5432, user: "u", password: "p", database: "d" },
  });
  assert.equal(cfg.graphqlPath, "/graphql");
  assert.deepEqual(cfg.schemas, ["public", "openbamz"]);
  assert.equal(cfg.identity(/* req */ {}), null);
  assert.equal(typeof cfg.logger.info, "function");
  assert.equal(cfg.connectionString, "postgres://u:p@h:5432/d");
  assert.equal(typeof cfg.pool.connect, "function");
});

test("normalizeConfig accepte un Pool existant", () => {
  const fakePool = { connect: () => {}, options: {
    host: "h", port: 5432, user: "u", password: "p", database: "d",
  } };
  const cfg = normalizeConfig({ db: fakePool });
  assert.equal(cfg.pool, fakePool);
  assert.equal(cfg.connectionString, "postgres://u:p@h:5432/d");
});

test("normalizeConfig respecte les surcharges", () => {
  const cfg = normalizeConfig({
    db: { host: "h", port: 5432, user: "u", password: "p", database: "d" },
    graphqlPath: "/api/graphql",
    schemas: ["public"],
    identity: (req) => req.user,
  });
  assert.equal(cfg.graphqlPath, "/api/graphql");
  assert.deepEqual(cfg.schemas, ["public"]);
  assert.equal(cfg.identity({ user: 42 }), 42);
});

test("normalizeConfig exige db", () => {
  assert.throws(() => normalizeConfig({}), /db/);
});
```

- [ ] **Step 2: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — « Cannot find module ... core/config.js ».

- [ ] **Step 3: Implémenter** `lib-openbamz/core/config.js`

```js
import pg from "pg";
import winston from "winston";

const { Pool } = pg;

const defaultLogger = winston.createLogger({
  level: "info",
  transports: [new winston.transports.Console()],
});

export function buildConnectionString(db) {
  const { user, password, host, port, database } = db;
  return `postgres://${user}:${password}@${host}:${port}/${database}`;
}

function isPool(db) {
  return db && typeof db.connect === "function";
}

export function normalizeConfig(config = {}) {
  const { db } = config;
  if (!db) {
    throw new Error("createBamz: config.db est requis (Pool pg ou objet de connexion)");
  }

  let pool;
  let connectionString;
  if (isPool(db)) {
    pool = db;
    connectionString = buildConnectionString(db.options ?? {});
  } else {
    connectionString = buildConnectionString(db);
    pool = new Pool(db);
  }

  return {
    pool,
    connectionString,
    identity: config.identity ?? (() => null),
    logger: config.logger ?? defaultLogger,
    schemas: config.schemas ?? ["public", "openbamz"],
    graphqlPath: config.graphqlPath ?? "/graphql",
  };
}
```

- [ ] **Step 4: Lancer le test et vérifier qu'il passe**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/core/config.js lib-openbamz/test/config.test.js
git commit -m "feat(lib): normalisation de la configuration (db/identity/logger/schemas)"
```

---

## Task 3: Registre de plugins et tri par dépendances

**Files:**
- Create: `lib-openbamz/core/registry.js`
- Test: `lib-openbamz/test/registry.test.js`

**Interfaces:**
- Consumes: rien.
- Produces: `createRegistry() → { use(plugin, options), list(), resolveOrder() }`. `list()` renvoie les entrées `{ plugin, options }` dans l'ordre d'insertion. `resolveOrder()` renvoie ces entrées triées par dépendances ; throw si un plugin n'a pas de `name` ou si un cycle est détecté. Le tri reprend l'algorithme de Kahn de `src/pluginManager.js:sortPluginByDependencies`.

- [ ] **Step 1: Écrire le test d'échec** dans `lib-openbamz/test/registry.test.js`

```js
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
  assert.throws(() => r.resolveOrder(), /circular|cycle/i);
});
```

- [ ] **Step 2: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `core/registry.js` introuvable.

- [ ] **Step 3: Implémenter** `lib-openbamz/core/registry.js`

```js
function topoSort(entries) {
  const byName = new Map(entries.map((e) => [e.plugin.name, e]));
  const dependents = new Map();
  const inDegree = new Map();

  for (const e of entries) {
    inDegree.set(e.plugin.name, 0);
    dependents.set(e.plugin.name, []);
  }
  for (const e of entries) {
    for (const dep of e.plugin.depends ?? []) {
      if (byName.has(dep)) {
        dependents.get(dep).push(e.plugin.name);
        inDegree.set(e.plugin.name, inDegree.get(e.plugin.name) + 1);
      }
    }
  }

  const queue = [];
  for (const [name, deg] of inDegree) {
    if (deg === 0) queue.push(name);
  }

  const sorted = [];
  while (queue.length) {
    const name = queue.shift();
    sorted.push(byName.get(name));
    for (const dependent of dependents.get(name)) {
      inDegree.set(dependent, inDegree.get(dependent) - 1);
      if (inDegree.get(dependent) === 0) queue.push(dependent);
    }
  }

  if (sorted.length !== entries.length) {
    const stuck = entries
      .filter((e) => !sorted.includes(e))
      .map((e) => e.plugin.name)
      .join(", ");
    throw new Error(`Dépendances circulaires entre plugins : ${stuck}`);
  }
  return sorted;
}

export function createRegistry() {
  const entries = [];
  const names = new Set();

  return {
    use(plugin, options = {}) {
      if (!plugin || typeof plugin.name !== "string" || plugin.name === "") {
        throw new Error("use(plugin): le plugin doit exposer un name (string non vide)");
      }
      if (names.has(plugin.name)) {
        throw new Error(`Plugin déjà enregistré : ${plugin.name}`);
      }
      names.add(plugin.name);
      entries.push({ plugin, options });
    },
    list() {
      return entries.slice();
    },
    resolveOrder() {
      return topoSort(entries.slice());
    },
  };
}
```

- [ ] **Step 4: Lancer le test et vérifier qu'il passe**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/core/registry.js lib-openbamz/test/registry.test.js
git commit -m "feat(lib): registre de plugins + tri topologique par dépendances"
```

---

## Task 4: Injection HTML du runtime bamz

**Files:**
- Create: `lib-openbamz/core/htmlInjector.js`
- Test: `lib-openbamz/test/htmlInjector.test.js`

**Interfaces:**
- Consumes: rien.
- Produces: `injectBamz(src, { pluginLibs, loggedIn }) → Promise<string>` (fonction pure : HTML en entrée → HTML en sortie, avec le script runtime injecté juste après `<body ...>`, un `body{opacity:0}` transitoire, et le chargement des libs front des plugins dans `window.BAMZ_PLUGINS`). `htmlInjectorMiddleware(getState) → expressMiddleware` où `getState()` renvoie `{ pluginLibs, loggedIn }`. Logique adaptée de `src/utils.js:injectBamz` et `src/pluginManager.js:middlewareMenuJS`, **sans** `appName`, sans route `/_openbamz_admin.js` : le loader de plugins est inliné.
- `pluginLibs` : tableau d'entrées `{ name, lib }` où `lib` est le chemin ESM servi sous `/<name>/<lib>`.

- [ ] **Step 1: Écrire le test d'échec** dans `lib-openbamz/test/htmlInjector.test.js`

```js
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
```

- [ ] **Step 2: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `core/htmlInjector.js` introuvable.

- [ ] **Step 3: Implémenter** `lib-openbamz/core/htmlInjector.js`

```js
const BAMZ_BODY_STYLE = "opacity: 0;";

function buildRuntimeScript({ pluginLibs, loggedIn }) {
  const libLoaders = pluginLibs
    .map(
      ({ name, lib }) =>
        `  window.BAMZ_PLUGINS[${JSON.stringify(name)}] = await import(${JSON.stringify(
          `/${name}/${lib}`,
        )});`,
    )
    .join("\n");

  return `<script id="bamz-app" type="module">
  window.LOGGED_BAMZ_USER = ${loggedIn ? "true" : "false"};
  window.bamzWaitLoaded = function () {
    if (window.BAMZ_LOADED) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject("bamz not loaded"), 5000);
      window.addEventListener("openbamz.plugin.loaded", () => { clearTimeout(t); resolve(); });
    });
  };
  window.bamzGetPlugin = async function (name) {
    await window.bamzWaitLoaded();
    return window.BAMZ_PLUGINS[name];
  };
  window.document.body.style.transition = "opacity 1s";
  window.BAMZ_PLUGINS = {};
${libLoaders}
  window.document.body.style.opacity = 1;
  window.BAMZ_LOADED = true;
  window.dispatchEvent(new CustomEvent("openbamz.plugin.loaded"));
</script>`;
}

export async function injectBamz(src, { pluginLibs = [], loggedIn = false } = {}) {
  const lower = src.toLowerCase();
  const indexBody = lower.indexOf("<body");
  if (indexBody === -1) {
    return src;
  }
  let out = src;
  let indexEndBody = out.toLowerCase().indexOf(">", indexBody);
  // injecter le style opacity:0 transitoire sur la balise body
  out = out.substring(0, indexEndBody) + ` style="${BAMZ_BODY_STYLE}"` + out.substring(indexEndBody);
  // recalculer la fin de <body ...> après ajout du style
  indexEndBody = out.toLowerCase().indexOf(">", indexBody);
  const script = buildRuntimeScript({ pluginLibs, loggedIn });
  out = out.substring(0, indexEndBody + 1) + script + out.substring(indexEndBody + 1);
  return out;
}

export function htmlInjectorMiddleware(getState) {
  return function (req, res, next) {
    if (req.method !== "GET") return next();
    const url = req.originalUrl.replace(/\?.*$/, "");
    if (!(url.endsWith(".html") || url.endsWith("/"))) return next();

    const originalSend = res.send.bind(res);
    res.send = (body) => {
      const contentType = res.getHeader("Content-Type") || "";
      if (typeof body === "string" && String(contentType).includes("text/html")) {
        return injectBamz(body, getState()).then((html) => originalSend(html));
      }
      return originalSend(body);
    };
    next();
  };
}
```

- [ ] **Step 4: Lancer le test et vérifier qu'il passe**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/core/htmlInjector.js lib-openbamz/test/htmlInjector.test.js
git commit -m "feat(lib): injection HTML opt-in du runtime bamz (mono-app)"
```

---

## Task 5: Preset PostGraphile mono-app

**Files:**
- Create: `lib-openbamz/core/graphilePreset.js`
- Test: `lib-openbamz/test/graphilePreset.test.js`

**Interfaces:**
- Consumes: rien (fabrique un objet de configuration pur).
- Produces: `buildAppPreset({ connectionString, schemas, graphqlPath, identity }) → presetObject`. Le preset étend `PostGraphileAmberPreset` + `PostGraphileConnectionFilterPreset`, réutilise l'`IdToNodeIdPlugin` (copié depuis `src/database/graphileConfig.js`), expose `schemas`, câble `grafserv.graphqlPath`/`graphiqlPath`/`eventStreamPath` sur `graphqlPath`, et un `grafast.context` qui applique le rôle Postgres issu de `identity(req)` (avec `forceRole` prioritaire pour les appels serveur). Contrairement à l'existant : **pas** de logique `jwt.bamz`, pas de `superuser`/`superpassword`, pas de branche `MONO_DATABASE`.

- [ ] **Step 1: Écrire le test d'échec** dans `lib-openbamz/test/graphilePreset.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAppPreset } from "../core/graphilePreset.js";

test("buildAppPreset câble les chemins et schémas", () => {
  const preset = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public", "openbamz", "ag_grid"],
    graphqlPath: "/graphql",
    identity: () => null,
  });
  assert.equal(preset.grafserv.graphqlPath, "/graphql");
  assert.equal(preset.grafserv.graphiqlPath, "/graphiql");
  assert.equal(preset.grafserv.eventStreamPath, "/graphql/stream");
  assert.ok(Array.isArray(preset.pgServices) && preset.pgServices.length === 1);
  assert.equal(typeof preset.grafast.context, "function");
});

test("le contexte applique le rôle issu de identity", () => {
  const preset = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public"],
    graphqlPath: "/graphql",
    identity: (req) => (req?.headers?.admin ? { role: "app_admin" } : null),
  });
  const reqAdmin = { headers: { admin: "1" } };
  const ctx = preset.grafast.context(
    { expressv4: { req: reqAdmin } },
    { contextValue: {} },
  );
  assert.equal(ctx.pgSettings.role, "app_admin");

  const ctxAnon = preset.grafast.context(
    { expressv4: { req: { headers: {} } } },
    { contextValue: {} },
  );
  assert.equal(ctxAnon.pgSettings.role, "anonymous");
});

test("forceRole surcharge l'identité (appel serveur)", () => {
  const preset = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public"],
    graphqlPath: "/graphql",
    identity: () => ({ role: "app_user" }),
  });
  const ctx = preset.grafast.context(
    { expressv4: { req: { headers: {} } } },
    { contextValue: { forceRole: { role: "app_admin" } } },
  );
  assert.equal(ctx.pgSettings.role, "app_admin");
});
```

- [ ] **Step 2: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `core/graphilePreset.js` introuvable.

- [ ] **Step 3: Implémenter** `lib-openbamz/core/graphilePreset.js`

```js
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { PostGraphileConnectionFilterPreset } from "postgraphile-plugin-connection-filter";
import { makePgService } from "postgraphile/adaptors/pg";

// Repris de src/database/graphileConfig.js : garde les "vrais noms" des tables/colonnes.
const IdToNodeIdPlugin = {
  name: "IdToNodeIdPlugin",
  version: "1.0.0",
  inflection: {
    replace: {
      pluralize: (_d, _p, str) => str,
      singularize: (_d, _p, str) => str,
      camelCase: (_d, _p, str) => str.replaceAll("-", "_"),
      upperCamelCase: (_d, _p, str) => str.replaceAll("-", "_"),
      nodeIdFieldName: () => "nodeId",
      _attributeName(previous, _options, details) {
        const { codec, attributeName } = details;
        const attribute = codec.attributes[attributeName];
        const baseName = attribute.extensions?.tags?.name || attributeName;
        const name = previous(details);
        if (baseName === "id" && name === "row_id" && !codec.isAnonymous) return "id";
        return name;
      },
    },
  },
};

export function buildAppPreset({ connectionString, schemas, graphqlPath, identity }) {
  return {
    extends: [PostGraphileAmberPreset, PostGraphileConnectionFilterPreset],
    plugins: [IdToNodeIdPlugin],
    disablePlugins: ["PgIndexBehaviorsPlugin"],
    pgServices: [makePgService({ connectionString, schemas })],
    grafserv: {
      watch: true,
      graphqlPath,
      graphiqlPath: graphqlPath.replace(/graphql$/, "graphiql"),
      eventStreamPath: `${graphqlPath}/stream`,
      maskError: (error) => error,
    },
    schema: {
      connectionFilterComputedColumns: false,
      connectionFilterSetofFunctions: false,
      connectionFilterArrays: false,
    },
    grafast: {
      context(requestContext, args) {
        const pgSettings = { ...args.contextValue?.pgSettings };
        pgSettings.role = "anonymous";
        const req = requestContext.expressv4?.req;
        const id = req ? identity(req) : null;
        if (id && typeof id.role === "string") {
          pgSettings.role = id.role;
        }
        return {
          pgSettings: {
            ...pgSettings,
            // un appel serveur peut forcer le rôle
            ...args.contextValue?.forceRole,
          },
        };
      },
    },
  };
}
```

- [ ] **Step 4: Lancer le test et vérifier qu'il passe**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/core/graphilePreset.js lib-openbamz/test/graphilePreset.test.js
git commit -m "feat(lib): preset PostGraphile mono-app (rôle via hook identity)"
```

---

## Task 6: Initialisation de schéma et construction GraphQL (intégration)

**Files:**
- Create: `lib-openbamz/core/database.js`
- Create: `lib-openbamz/test/helpers/db.js`
- Test: `lib-openbamz/test/database.test.js`

**Interfaces:**
- Consumes: `buildAppPreset` (Task 5).
- Produces: `initSchemas(pool) → Promise<void>` (crée `CREATE SCHEMA IF NOT EXISTS openbamz`) ; `buildGraphql(preset) → Promise<{ pgl, serv }>` (instancie PostGraphile et crée le `serv` grafserv express-v4, monté ensuite via `serv.addTo(app, server)`) ; `runGraphql(pgl, query, { role } = {}) → Promise<data>` (exécute une requête via `grafast`, avec `forceRole` optionnel). Adapté de `src/database/graphql.js` (`getDbGraphql`/`initDatabase`/`runDbGraphql`) sans multi-tenant.

- [ ] **Step 1: Écrire le helper de test** `lib-openbamz/test/helpers/db.js`

```js
import pg from "pg";

const { Pool } = pg;

// Renvoie un Pool si TEST_DATABASE_URL est défini, sinon null (tests skippés).
export function testPool() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return null;
  return new Pool({ connectionString: url });
}

export function testConnectionString() {
  return process.env.TEST_DATABASE_URL || null;
}
```

- [ ] **Step 2: Écrire le test d'échec** dans `lib-openbamz/test/database.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { testPool, testConnectionString } from "./helpers/db.js";
import { initSchemas, buildGraphql, runGraphql } from "../core/database.js";
import { buildAppPreset } from "../core/graphilePreset.js";

const pool = testPool();
const skip = !pool ? "TEST_DATABASE_URL non défini" : false;

test("initSchemas crée le schéma openbamz", { skip }, async () => {
  await initSchemas(pool);
  const { rows } = await pool.query(
    "select schema_name from information_schema.schemata where schema_name = 'openbamz'",
  );
  assert.equal(rows.length, 1);
});

test("buildGraphql + runGraphql répondent à l'introspection", { skip }, async () => {
  await initSchemas(pool);
  const preset = buildAppPreset({
    connectionString: testConnectionString(),
    schemas: ["public", "openbamz"],
    graphqlPath: "/graphql",
    identity: () => null,
  });
  const { pgl } = await buildGraphql(preset);
  const data = await runGraphql(pgl, "{ __schema { queryType { name } } }");
  assert.equal(data.__schema.queryType.name, "Query");
});

test.after(async () => {
  if (pool) await pool.end();
});
```

- [ ] **Step 3: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `core/database.js` introuvable (les tests d'intégration sont skippés si `TEST_DATABASE_URL` absent, mais l'import échoue tant que le fichier n'existe pas).

- [ ] **Step 4: Implémenter** `lib-openbamz/core/database.js`

```js
import { postgraphile } from "postgraphile";
import { grafast } from "grafast";
import { grafserv } from "postgraphile/grafserv/express/v4";

export async function initSchemas(pool) {
  await pool.query("CREATE SCHEMA IF NOT EXISTS openbamz");
}

export async function buildGraphql(preset) {
  const pgl = postgraphile(preset);
  const serv = pgl.createServ(grafserv);
  return { pgl, serv };
}

export async function runGraphql(pgl, query, { role } = {}) {
  const { schema, resolvedPreset } = await pgl.getSchemaResult();
  const result = await grafast({
    schema,
    resolvedPreset,
    requestContext: { node: { req: { headers: {} } } },
    source: query,
    variableValues: {},
    contextValue: role ? { forceRole: { role } } : {},
  });
  if (result.errors?.length > 0) {
    throw result.errors;
  }
  return result.data;
}
```

- [ ] **Step 5: Lancer les tests**

Run: `npm test`
Expected: si `TEST_DATABASE_URL` absent → PASS avec les 2 tests DB marqués « skipped ». Si présent → PASS réel.
(Optionnel avec base : `TEST_DATABASE_URL=postgres://user:pass@localhost:5432/testdb npm test`.)

- [ ] **Step 6: Commit**

```bash
git add lib-openbamz/core/database.js lib-openbamz/test/helpers/db.js lib-openbamz/test/database.test.js
git commit -m "feat(lib): init schéma + construction/exécution GraphQL (mono-app)"
```

---

## Task 7: Worker graphile-worker

**Files:**
- Create: `lib-openbamz/core/worker.js`
- Test: `lib-openbamz/test/worker.test.js`

**Interfaces:**
- Consumes: rien.
- Produces: `startWorker({ connectionString, taskList }) → Promise<{ runner, addJob }>` (démarre `graphile-worker` via `run` avec `taskList`) ; `makeRunTask(runner) → (name, payload) => Promise<void>` (enfile un job via `runner.addJob`). Adapté de l'usage de `graphile-worker` dans `src/database/init.js:startWorkers`.

- [ ] **Step 1: Écrire le test d'échec** dans `lib-openbamz/test/worker.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { testConnectionString } from "./helpers/db.js";
import { startWorker, makeRunTask } from "../core/worker.js";

const connectionString = testConnectionString();
const skip = !connectionString ? "TEST_DATABASE_URL non défini" : false;

test("makeRunTask enfile un job traité par le worker", { skip }, async () => {
  let received = null;
  const { runner } = await startWorker({
    connectionString,
    taskList: {
      ping: async (payload) => { received = payload; },
    },
  });
  const runTask = makeRunTask(runner);
  await runTask("ping", { hello: "world" });

  // laisser le temps au worker de traiter le job
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(received, { hello: "world" });
  await runner.stop();
});

test("makeRunTask renvoie une fonction", () => {
  const fakeRunner = { addJob: async () => {} };
  assert.equal(typeof makeRunTask(fakeRunner), "function");
});
```

- [ ] **Step 2: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `core/worker.js` introuvable.

- [ ] **Step 3: Implémenter** `lib-openbamz/core/worker.js`

```js
import { run } from "graphile-worker";

export async function startWorker({ connectionString, taskList }) {
  const runner = await run({
    connectionString,
    concurrency: 5,
    noHandleSignals: true,
    taskList: taskList ?? {},
  });
  return {
    runner,
    addJob: (name, payload) => runner.addJob(name, payload),
  };
}

export function makeRunTask(runner) {
  return (name, payload) => runner.addJob(name, payload);
}
```

- [ ] **Step 4: Lancer les tests**

Run: `npm test`
Expected: si `TEST_DATABASE_URL` absent → le 1er test « skipped », le 2e PASS. Si présent → les deux PASS.

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/core/worker.js lib-openbamz/test/worker.test.js
git commit -m "feat(lib): worker graphile-worker + runTask"
```

---

## Task 8: Attache websocket

**Files:**
- Create: `lib-openbamz/core/websocket.js`
- Test: `lib-openbamz/test/websocket.test.js`

**Interfaces:**
- Consumes: rien.
- Produces: `attachWebsocket(server) → io` (attache `socket.io` au serveur HTTP fourni, gère `joinRoom`/`leaveRoom` comme `src/websocket.js`) ; `getIo() → io | null` (dernière instance attachée, ou `null`).

- [ ] **Step 1: Écrire le test d'échec** dans `lib-openbamz/test/websocket.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { attachWebsocket, getIo } from "../core/websocket.js";

test("attachWebsocket renvoie une instance io exposée par getIo", () => {
  const server = createServer();
  const io = attachWebsocket(server);
  assert.equal(typeof io.on, "function");
  assert.equal(typeof io.emit, "function");
  assert.equal(getIo(), io);
  io.close();
});
```

- [ ] **Step 2: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `core/websocket.js` introuvable.

- [ ] **Step 3: Implémenter** `lib-openbamz/core/websocket.js`

```js
import { Server } from "socket.io";

let _io = null;

export function attachWebsocket(server) {
  _io = new Server(server);
  _io.on("connection", (socket) => {
    socket.on("joinRoom", (room) => socket.join(room));
    socket.on("leaveRoom", (room) => socket.leave(room));
  });
  return _io;
}

export function getIo() {
  return _io;
}
```

- [ ] **Step 4: Lancer le test et vérifier qu'il passe**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib-openbamz/core/websocket.js lib-openbamz/test/websocket.test.js
git commit -m "feat(lib): attache socket.io au serveur de l'hôte"
```

---

## Task 9: Façade createBamz (use / init / mount / close) + bamz-lib

**Files:**
- Create: `lib-openbamz/index.js`
- Create: `lib-openbamz/client/bamz-client.mjs` (copie de `src/lib-client/bamz-client.mjs`)
- Test: `lib-openbamz/test/integration.test.js`

**Interfaces:**
- Consumes: `normalizeConfig` (T2), `createRegistry` (T3), `injectBamz`/`htmlInjectorMiddleware` (T4), `buildAppPreset` (T5), `initSchemas`/`buildGraphql`/`runGraphql` (T6), `startWorker`/`makeRunTask` (T7), `attachWebsocket` (T8).
- Produces: `createBamz(config) → instance`. `instance.use(plugin, options)` délègue au registre. `instance.init()` : normalise la config, résout l'ordre des plugins, `initSchemas`, exécute `prepareDatabase` de chaque plugin (ordre deps), exécute `init` de chaque plugin en collectant `{ router, graphqlSchemas, frontEndLib, menu, cors, tasks }`, construit le preset avec l'union des schémas, `buildGraphql`, démarre le worker avec l'union des `tasks`. `instance.mount(app, { server })` : monte GraphQL via `serv.addTo(app, server)`, les routers plugins sous `/<name>/`, la route `/bamz-lib/` (statique du dossier `client/`), expose `instance.htmlInjector`, et attache le websocket si `server` fourni. `instance.runTask(name, payload)`, `instance.graphql.run(query, opts)`, `instance.db.pool`, `instance.close()`.

- [ ] **Step 1: Copier le client bamz-lib**

Run: `cp src/lib-client/bamz-client.mjs lib-openbamz/client/bamz-client.mjs`
(Créer le dossier au besoin : `mkdir -p lib-openbamz/client`.)

- [ ] **Step 2: Écrire le test d'échec** dans `lib-openbamz/test/integration.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import { createBamz } from "../index.js";
import { testConnectionString } from "./helpers/db.js";

const connectionString = testConnectionString();
const skip = !connectionString ? "TEST_DATABASE_URL non défini" : false;

function parseUrl(url) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ""),
  };
}

async function listen(app) {
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  return { server, port: server.address().port };
}

test("createBamz expose l'API attendue", () => {
  const bamz = createBamz({
    db: { host: "h", port: 5432, user: "u", password: "p", database: "d" },
  });
  assert.equal(typeof bamz.use, "function");
  assert.equal(typeof bamz.init, "function");
  assert.equal(typeof bamz.mount, "function");
  assert.equal(typeof bamz.close, "function");
  assert.equal(typeof bamz.runTask, "function");
  assert.equal(typeof bamz.graphql.run, "function");
});

test("un router de plugin est monté sous /<name>/", { skip }, async () => {
  const bamz = createBamz({ db: parseUrl(connectionString) });
  const pluginRouter = express.Router();
  pluginRouter.get("/ping", (req, res) => res.json({ ok: true }));
  bamz.use({ name: "demo", async init() { return { router: pluginRouter }; } });

  await bamz.init();
  const app = express();
  await bamz.mount(app, {});
  const { server, port } = await listen(app);

  const res = await fetch(`http://localhost:${port}/demo/ping`);
  assert.deepEqual(await res.json(), { ok: true });

  server.close();
  await bamz.close();
});

test("l'endpoint GraphQL répond à une introspection POST", { skip }, async () => {
  const bamz = createBamz({ db: parseUrl(connectionString) });
  await bamz.init();
  const app = express();
  await bamz.mount(app, {});
  const { server, port } = await listen(app);

  const res = await fetch(`http://localhost:${port}/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "{ __schema { queryType { name } } }" }),
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.data.__schema.queryType.name, "Query");

  server.close();
  await bamz.close();
});

test("bamz-lib est servi sous /bamz-lib/", { skip }, async () => {
  const bamz = createBamz({ db: parseUrl(connectionString) });
  await bamz.init();
  const app = express();
  await bamz.mount(app, {});
  const { server, port } = await listen(app);
  const res = await fetch(`http://localhost:${port}/bamz-lib/bamz-client.mjs`);
  assert.equal(res.status, 200);
  server.close();
  await bamz.close();
});
```

- [ ] **Step 3: Lancer le test et vérifier l'échec**

Run: `npm test`
Expected: FAIL — module `../index.js` introuvable.

- [ ] **Step 4: Implémenter** `lib-openbamz/index.js`

```js
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { normalizeConfig } from "./core/config.js";
import { createRegistry } from "./core/registry.js";
import { buildAppPreset } from "./core/graphilePreset.js";
import { initSchemas, buildGraphql, runGraphql } from "./core/database.js";
import { startWorker, makeRunTask } from "./core/worker.js";
import { attachWebsocket } from "./core/websocket.js";
import { htmlInjectorMiddleware } from "./core/htmlInjector.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function asArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

export function createBamz(rawConfig) {
  const registry = createRegistry();
  let cfg = null;
  let state = null; // { pgl, handler, workerRunner, mountedPlugins, pluginLibs, loggedInGetter }

  const instance = {
    use(plugin, options = {}) {
      registry.use(plugin, options);
      return instance;
    },

    async init() {
      cfg = normalizeConfig(rawConfig);
      const ordered = registry.resolveOrder();

      await initSchemas(cfg.pool);

      // prepareDatabase (ordre des dépendances)
      for (const { plugin } of ordered) {
        if (typeof plugin.prepareDatabase === "function") {
          await plugin.prepareDatabase({ db: cfg.pool, logger: cfg.logger });
        }
      }

      // init des plugins → collecte
      const mountedPlugins = [];
      const extraSchemas = [];
      const taskList = {};
      const pluginLibs = [];
      for (const { plugin } of ordered) {
        let result = {};
        if (typeof plugin.init === "function") {
          result =
            (await plugin.init({
              db: cfg.pool,
              graphql: { run: (q, o) => runGraphql(state.pgl, q, o) },
              logger: cfg.logger,
              identity: cfg.identity,
            })) ?? {};
        }
        mountedPlugins.push({ name: plugin.name, router: result.router });
        for (const s of asArray(result.graphqlSchemas)) extraSchemas.push(s);
        for (const lib of asArray(result.frontEndLib)) {
          pluginLibs.push({ name: plugin.name, lib });
        }
        Object.assign(taskList, result.tasks ?? {});
      }

      // GraphQL unique (schémas = base + plugins, dédupliqués)
      const schemas = [...new Set([...cfg.schemas, ...extraSchemas])];
      const preset = buildAppPreset({
        connectionString: cfg.connectionString,
        schemas,
        graphqlPath: cfg.graphqlPath,
        identity: cfg.identity,
      });
      const { pgl, serv } = await buildGraphql(preset);

      // Worker (si des tâches existent)
      let workerRunner = null;
      if (Object.keys(taskList).length > 0) {
        const { runner } = await startWorker({
          connectionString: cfg.connectionString,
          taskList,
        });
        workerRunner = runner;
      }

      state = { pgl, serv, workerRunner, mountedPlugins, pluginLibs, loggedIn: false };
      // rebrancher graphql.run maintenant que pgl existe
      instance.graphql.run = (q, o) => runGraphql(pgl, q, o);
      return instance;
    },

    async mount(app, { server } = {}) {
      if (!state) throw new Error("bamz.mount: appeler init() avant mount()");

      // GraphQL : monte /graphql (+ /graphiql, SSE) sur l'app de l'hôte.
      // server (optionnel) permet à grafserv d'attacher les subscriptions.
      await state.serv.addTo(app, server ?? null);

      // Routers plugins
      for (const p of state.mountedPlugins) {
        if (p.router) app.use(`/${p.name}/`, p.router);
      }

      // bamz-lib
      app.use("/bamz-lib/", express.static(path.join(__dirname, "client")));

      // websocket optionnel
      if (server) attachWebsocket(server);

      return instance;
    },

    htmlInjector() {
      return htmlInjectorMiddleware(() => ({
        pluginLibs: state?.pluginLibs ?? [],
        loggedIn: state?.loggedIn ?? false,
      }));
    },

    runTask(name, payload) {
      if (!state?.workerRunner) {
        throw new Error("bamz.runTask: aucun worker démarré (aucune tâche de plugin)");
      }
      return makeRunTask(state.workerRunner)(name, payload);
    },

    graphql: {
      run(query, opts) {
        if (!state) throw new Error("bamz.graphql.run: appeler init() avant");
        return runGraphql(state.pgl, query, opts);
      },
    },

    get db() {
      return { pool: cfg?.pool ?? null };
    },

    async close() {
      if (state?.workerRunner) await state.workerRunner.stop();
      if (cfg?.pool && typeof cfg.pool.end === "function") await cfg.pool.end();
      state = null;
    },
  };

  return instance;
}
```

> Note pour l'implémenteur : `serv.addTo(app, server)` est le montage grafserv éprouvé dans `src/index.js:616`. Il enregistre les routes GraphQL au `graphqlPath` du preset. `server` est optionnel (utilisé pour les subscriptions/SSE) — passer `null` si l'hôte n'a pas encore de serveur. Appeler `addTo` **avant** `app.listen()` de l'hôte. Le test d'intégration « endpoint GraphQL » ci-dessous valide ce câblage contre la vraie base.

- [ ] **Step 5: Lancer les tests**

Run: `npm test`
Expected: sans base → « createBamz expose l'API attendue » PASS, les 3 tests d'intégration « skipped ». Avec `TEST_DATABASE_URL` → les 4 PASS.

- [ ] **Step 6: Commit**

```bash
git add lib-openbamz/index.js lib-openbamz/client/ lib-openbamz/test/integration.test.js
git commit -m "feat(lib): façade createBamz (use/init/mount/close) + service bamz-lib"
```

---

## Task 10: README d'usage de la librairie

**Files:**
- Create: `lib-openbamz/README.md`

**Interfaces:**
- Consumes: l'API publique complète (Task 9).
- Produces: documentation d'usage.

- [ ] **Step 1: Écrire** `lib-openbamz/README.md`

````markdown
# openbamz-lib

Open BamZ en **mode librairie** : votre projet hôte possède Express et son
frontend, et importe Open BamZ pour bénéficier du runtime (GraphQL, worker,
websocket, plugins). Modèle **1 projet = 1 app**.

## Installation

Le package vit dans ce dépôt (`lib-openbamz/`). Depuis un projet hôte du même
monorepo :

```js
import { createBamz } from "openbamz-lib";
```

## Usage

```js
import express from "express";
import { createBamz } from "openbamz-lib";
import usersPlugin from "openbamz-plugin-users";
import agGridPlugin from "openbamz-plugin-ag-grid";

const app = express();

const bamz = createBamz({
  db: { host: "localhost", port: 5432, user: "app", password: "secret", database: "myapp" },
  identity: (req) => req.user,   // optionnel : alimente le rôle GraphQL
});

bamz.use(usersPlugin, { /* options */ });
bamz.use(agGridPlugin);

await bamz.init();

// injection HTML opt-in (avant express.static de votre front)
app.use(bamz.htmlInjector());

const server = app.listen(3000, async () => {
  await bamz.mount(app, { server }); // websocket activé car server fourni
});
```

## API

| Membre | Description |
|--------|-------------|
| `createBamz(config)` | Fabrique une instance. |
| `bamz.use(plugin, options)` | Enregistre un plugin (avant `init`). |
| `bamz.init()` | Prépare la base + plugins + GraphQL + worker. |
| `bamz.mount(app, { server })` | Monte les routes ; `server` active socket.io. |
| `bamz.htmlInjector()` | Middleware d'injection HTML opt-in. |
| `bamz.graphql.run(query, { role })` | Requête GraphQL côté serveur. |
| `bamz.runTask(name, payload)` | Enfile une tâche worker. |
| `bamz.db.pool` | Le Pool `pg` sous-jacent. |
| `bamz.close()` | Arrêt propre (worker + pool). |

## Config

| Clé | Type | Défaut | Description |
|-----|------|--------|-------------|
| `db` | `pg.Pool` \| objet | — (requis) | Connexion à l'unique base. |
| `identity` | `(req) => { role } \| null` | `() => null` | Identité → rôle Postgres. |
| `logger` | winston-like | winston console | Journalisation. |
| `schemas` | `string[]` | `["public", "openbamz"]` | Schémas GraphQL de base. |
| `graphqlPath` | `string` | `/graphql` | Préfixe GraphQL. |

## Contrat plugin

```js
export default {
  name: "mon-plugin",
  depends: ["autre-plugin"],
  async prepareDatabase({ db, logger }) {},
  async init({ db, graphql, logger, identity }) {
    return { router, graphqlSchemas, frontEndLib, menu, cors, tasks };
  },
};
```
````

- [ ] **Step 2: Commit**

```bash
git add lib-openbamz/README.md
git commit -m "docs(lib): README d'usage du mode librairie"
```

---

## Self-Review (rempli par l'auteur du plan)

**Couverture de la spec :**
- §2 API publique → Tasks 2, 9 (createBamz/use/init/mount/close/runTask/graphql.run/db.pool). ✅
- §3 Base de données (une seule, fournie, dé-env) → Tasks 2, 6. ✅
- §4 Init schémas + prepareDatabase direct, GraphQL unique → Tasks 6, 9. ✅
- §5 Runtime front (bamz-lib + injection opt-in) → Tasks 4, 9. ✅
- §6 Identité / rôle GraphQL via hook → Tasks 5, 9. ✅
- §7 Worker + websocket → Tasks 7, 8, 9. ✅
- §8 Contrat plugin (forme figée) → Tasks 3, 9 (consommé par init). ✅
- §9 Hors périmètre (multi-tenant, base main, control-plane, auth cœur, UI admin) → aucun task ne les implémente ; `src/` non modifié (contrainte globale). ✅
- Emplacement `lib-openbamz/` → Task 1. ✅

**Points ouverts de la spec §11 (assumés dans le plan) :**
- Format `config.db` : Pool **ou** objet → tranché en Task 2.
- Contenu résiduel du schéma `openbamz` : réduit à `CREATE SCHEMA IF NOT EXISTS openbamz` (Task 6) ; à enrichir si un plugin l'exige.
- Distribution de `bamz-lib` : **route servie** `/bamz-lib/` (Task 9).
- Nom du package : `openbamz-lib` (Task 1).

**Risque connu à valider en exécution :** le câblage du handler `grafserv` express-v4 dans `mount` (Task 9, Step 5) — le contrat `handler(req,res,next)` vs `serv.addTo(app, server)` doit être confirmé au premier test d'intégration ; la note d'implémentation donne l'alternative.
