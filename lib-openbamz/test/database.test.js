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
  const { pgl, serv } = await buildGraphql(preset);
  const data = await runGraphql(pgl, "{ __schema { queryType { name } } }");
  assert.equal(data.__schema.queryType.name, "Query");
  await serv.release();
});

test.after(async () => {
  if (pool) await pool.end();
});
