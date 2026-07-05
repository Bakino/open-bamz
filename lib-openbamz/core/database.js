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
