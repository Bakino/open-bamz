import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { normalizeConfig } from "./core/config.js";
import { createRegistry } from "./core/registry.js";
import { buildAppPreset } from "./core/graphilePreset.js";
import { initSchemas, buildGraphql, runGraphql } from "./core/database.js";
import { startWorker, makeRunTask } from "./core/worker.js";
import { attachWebsocket, getIo } from "./core/websocket.js";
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
      try {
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
                graphql: instance.graphql,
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
          watch: cfg.watch,
          debug: cfg.debug,
        });
        const { pgl, serv } = await buildGraphql(preset);
        state = { pgl, serv, workerRunner: null, mountedPlugins, pluginLibs, loggedIn: false };

        // Worker (si des tâches existent) — state existe déjà, donc close() peut
        // libérer serv/pgl même si le démarrage du worker échoue.
        if (Object.keys(taskList).length > 0) {
          const { runner } = await startWorker({
            connectionString: cfg.connectionString,
            taskList,
          });
          state.workerRunner = runner;
        }

        return instance;
      } catch (err) {
        await instance.close().catch(() => {});
        throw err;
      }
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

    get io() {
      return getIo();
    },

    async close() {
      if (state?.workerRunner) await state.workerRunner.stop();
      if (state?.serv?.release) await state.serv.release();
      const io = getIo();
      if (io && typeof io.close === "function") io.close();
      if (cfg?.pool && typeof cfg.pool.end === "function") await cfg.pool.end();
      state = null;
      cfg = null;
    },
  };

  return instance;
}
