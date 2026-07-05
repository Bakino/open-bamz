import pg from "pg";
import winston from "winston";

const { Pool } = pg;

const defaultLogger = winston.createLogger({
  level: "info",
  transports: [new winston.transports.Console()],
});

export function buildConnectionString(db) {
  if (db.connectionString) return db.connectionString;
  const { user, password, host, port, database } = db;
  const u = encodeURIComponent(user ?? "");
  const p = encodeURIComponent(password ?? "");
  return `postgres://${u}:${p}@${host}:${port}/${database}`;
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
    connectionString = db.options?.connectionString ?? buildConnectionString(db.options ?? {});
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
    // watch:true = rechargement à chaud du schéma GraphQL (LISTEN/NOTIFY), défaut
    // public de la lib. Note: watch:true ouvre une connexion LISTEN persistante qui
    // empêche l'arrêt "naturel" du process ; l'hôte doit gérer son cycle de vie
    // (les tests d'intégration passent explicitement watch:false pour sortir proprement).
    watch: config.watch ?? true,
    debug: config.debug ?? false,
  };
}
