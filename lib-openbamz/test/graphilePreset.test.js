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

test("watch par défaut à false, activable via l'option watch", () => {
  const presetDefault = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public"],
    graphqlPath: "/graphql",
    identity: () => null,
  });
  assert.equal(presetDefault.grafserv.watch, false);

  const presetWatch = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public"],
    graphqlPath: "/graphql",
    identity: () => null,
    watch: true,
  });
  assert.equal(presetWatch.grafserv.watch, true);
});

test("maskError absent par défaut, présent seulement en debug", () => {
  const presetDefault = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public"],
    graphqlPath: "/graphql",
    identity: () => null,
  });
  assert.equal(presetDefault.grafserv.maskError, undefined);

  const presetDebug = buildAppPreset({
    connectionString: "postgres://u:p@h:5432/d",
    schemas: ["public"],
    graphqlPath: "/graphql",
    identity: () => null,
    debug: true,
  });
  assert.equal(typeof presetDebug.grafserv.maskError, "function");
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
