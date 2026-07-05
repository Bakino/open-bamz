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
  // watch:false en test : watch:true (défaut public) garde une connexion LISTEN
  // ouverte qui empêche le process de sortir ; on teste ici le cycle de vie complet.
  const bamz = createBamz({ db: parseUrl(connectionString), watch: false });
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
  // watch:false en test : watch:true (défaut public) garde une connexion LISTEN
  // ouverte qui empêche le process de sortir ; on teste ici le cycle de vie complet.
  const bamz = createBamz({ db: parseUrl(connectionString), watch: false });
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
  // watch:false en test : watch:true (défaut public) garde une connexion LISTEN
  // ouverte qui empêche le process de sortir ; on teste ici le cycle de vie complet.
  const bamz = createBamz({ db: parseUrl(connectionString), watch: false });
  await bamz.init();
  const app = express();
  await bamz.mount(app, {});
  const { server, port } = await listen(app);
  const res = await fetch(`http://localhost:${port}/bamz-lib/bamz-client.mjs`);
  assert.equal(res.status, 200);
  server.close();
  await bamz.close();
});
