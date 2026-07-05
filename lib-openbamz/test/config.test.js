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
  assert.equal(cfg.watch, true);
});

test("normalizeConfig respecte la surcharge watch", () => {
  const cfg = normalizeConfig({
    db: { host: "h", port: 5432, user: "u", password: "p", database: "d" },
    watch: false,
  });
  assert.equal(cfg.watch, false);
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

test("buildConnectionString renvoie connectionString telle quelle si fournie", () => {
  const url = buildConnectionString({ connectionString: "postgres://x" });
  assert.equal(url, "postgres://x");
});

test("buildConnectionString encode user/password", () => {
  const url = buildConnectionString({
    host: "h", port: 5432, user: "u", password: "p@ss:w/rd", database: "d",
  });
  assert.ok(url.includes("p%40ss%3Aw%2Frd"));
  assert.ok(!url.includes("p@ss"));
});

test("normalizeConfig avec un Pool utilise options.connectionString si présente", () => {
  const fakePool = {
    connect() {},
    options: { connectionString: "postgres://u:p@h:5432/d" },
  };
  const cfg = normalizeConfig({ db: fakePool });
  assert.equal(cfg.connectionString, "postgres://u:p@h:5432/d");
});
