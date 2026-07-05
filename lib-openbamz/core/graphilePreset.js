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

export function buildAppPreset({ connectionString, schemas, graphqlPath, identity, watch = false, debug = false }) {
  return {
    extends: [PostGraphileAmberPreset, PostGraphileConnectionFilterPreset],
    plugins: [IdToNodeIdPlugin],
    disablePlugins: ["PgIndexBehaviorsPlugin"],
    pgServices: [makePgService({ connectionString, schemas })],
    grafserv: {
      watch,
      graphqlPath,
      graphiqlPath: graphqlPath.replace(/graphql$/, "graphiql"),
      eventStreamPath: `${graphqlPath}/stream`,
      // erreurs masquées par défaut (grafserv) ; brutes seulement en debug
      ...(debug ? { maskError: (error) => error } : {}),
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
