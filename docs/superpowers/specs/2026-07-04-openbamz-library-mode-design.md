# Open BamZ — Mode librairie (inversion de contrôle)

> Design validé le 2026-07-04. Objectif : offrir une nouvelle façon d'utiliser
> Open BamZ où **un projet hôte importe Open BamZ comme librairie**, au lieu du
> mode serveur historique où Open BamZ possède le processus et découvre apps et
> plugins sur le disque.

---

## 1. Contexte & motivation

### 1.1 Mode actuel (serveur autonome)

Aujourd'hui, Open BamZ est un **serveur autonome** (`node src/index.js`) qui :

- possède le processus et crée l'instance Express (port 3000) — `src/index.js` ;
- **découvre les applications** en scannant `DATA_DIR/apps/*` (frontend `public/`,
  backend `routers/`, `schedulers/`, `database/`, `init.js`) — `src/appManager.js` ;
- **découvre les plugins** en scannant `PLUGINS_DIR/*` — `src/pluginManager.js` ;
- est **multi-tenant** : une base Postgres par app, une base « main » `_openbamz`
  (comptes, sessions, registre d'apps, cache hostname), et un **control-plane
  piloté par événements DB + graphile-worker** (`createDatabase`, `dropDatabase`,
  `addPlugin`, `removePlugin`, `updateHostnameCache`).

### 1.2 Mode cible (librairie embarquée)

On inverse le contrôle : **le projet hôte possède le processus, Express et son
frontend** ; Open BamZ devient une **librairie montable** qui fournit le runtime
(GraphQL, worker, websocket, runtime front, système de plugins).

### 1.3 Décisions structurantes (validées)

| Sujet | Décision |
|-------|----------|
| Modèle app | **1 projet hôte = 1 app** — fin du multi-tenant |
| Serveur HTTP | **L'hôte possède Express** ; openbamz = routeur/middleware montable |
| Base de données | **Une seule base fournie par l'hôte** ; la base main `_openbamz` disparaît |
| Comptes / sessions / registre plugins | **Supprimés du cœur** (le code hôte fait foi) |
| Authentification | **Sort du cœur** → plugin ou middleware de l'hôte ; le cœur lit l'identité via un hook `identity(req)` |
| Frontend | **L'hôte sert son front** ; openbamz fournit le runtime (`bamz-lib` + injection **opt-in**) |
| Enregistrement plugins | **Impératif** : `bamz.use(plugin, options)` puis `bamz.mount(app)` |
| Cohabitation | **Nouvelle librairie en parallèle** — le serveur actuel (`src/`) n'est pas modifié |
| Emplacement | Dossier **`lib-openbamz/`** à la racine du repo |

---

## 2. API publique

### 2.1 Usage nominal

```js
import express from "express";
import { createBamz } from "openbamz-lib";
import usersPlugin from "openbamz-plugin-users";
import agGridPlugin from "openbamz-plugin-ag-grid";

const app = express();

const bamz = createBamz({
  db: pool,                      // Pool `pg` OU { host, port, user, password, database }
  identity: (req) => req.user,   // optionnel — alimente le rôle GraphQL (voir §6)
  logger,                        // optionnel — winston par défaut
});

bamz.use(usersPlugin, { /* options du plugin */ });
bamz.use(agGridPlugin);

await bamz.init();                   // prépare la base + plugins + build GraphQL + worker
await bamz.mount(app, { server });   // monte /graphql, routers plugins, injection opt-in, websocket

app.listen(3000);
```

### 2.2 Surface d'API

| Membre | Rôle |
|--------|------|
| `createBamz(config)` | Fabrique une instance. Ne touche ni à la base ni à Express. |
| `bamz.use(plugin, options)` | Enregistre un plugin (impératif). Cumulatif. À appeler avant `init()`. |
| `bamz.init()` | **Idempotent.** Trie les plugins par dépendances, exécute `prepareDatabase`, appelle `init` des plugins, construit l'instance PostGraphile unique, démarre le worker. |
| `bamz.mount(app, { server })` | Monte sur l'app Express de l'hôte : `/graphql` (+ `/graphiql`), les routers des plugins sous `/<name>/`, la route servant `bamz-lib`. `server` (optionnel) active socket.io. |
| `bamz.htmlInjector()` | Renvoie un middleware Express d'**injection HTML opt-in** (voir §5). |
| `bamz.graphql.run(query, opts?)` | Exécute une requête GraphQL en interne (repris de `runDbGraphql`). |
| `bamz.db.pool` | Accès au Pool `pg` sous-jacent. |
| `bamz.runTask(name, payload)` | Enfile une tâche graphile-worker (remplace `runPluginTask`). |
| `bamz.close()` | Arrête worker/websocket et libère l'instance GraphQL (pour tests / arrêt propre). |

### 2.3 Configuration `createBamz`

| Clé | Type | Défaut | Description |
|-----|------|--------|-------------|
| `db` | `pg.Pool` \| objet | — (requis) | Connexion à l'unique base de l'app. |
| `identity` | `(req) => any` | `() => null` | Extrait l'identité de la requête (voir §6). |
| `logger` | objet winston-like | winston par défaut | Journalisation. |
| `schemas` | `string[]` | `["public", "openbamz"]` | Schémas Postgres de base exposés par GraphQL (les plugins en ajoutent). |
| `graphqlPath` | `string` | `/graphql` | Préfixe de montage GraphQL. |

---

## 3. Architecture interne & réutilisation

Le cœur réutilise les modules existants, **dé-couplés de `process.env`** (les
options viennent de la config, plus des variables d'environnement globales).

```
lib-openbamz/
  index.js               createBamz / use / init / mount / close
  core/database.js       init des schémas + instance PostGraphile unique
                         (repris de src/database/graphql.js + dbAccess.js, sans multi-tenant)
  core/plugins.js        registre + tri par dépendances + cycle de vie
                         (repris de src/pluginManager.js, sans contextOfApp/hasPlugin)
  core/worker.js         graphile-worker sur la connexion fournie
  core/websocket.js      socket.io attaché au serveur de l'hôte
  core/htmlInjector.js   injection HTML opt-in (repris de src/utils.injectBamz + middlewareMenuJS)
  client/                bamz-lib (repris de src/lib-client)
```

**Points de dé-couplage à traiter lors de l'implémentation :**

- `dbAccess.js` lit `MAIN_DB_OPTIONS` depuis `process.env` → remplacer par la
  connexion injectée.
- `graphql.js` gère un cache **par appName** et appelle `contextOfApp(appName)` →
  remplacer par **une** instance et un calcul de schémas basé sur les plugins
  enregistrés (plus de requête `openbamz.plugins`).
- `pluginManager.js` scanne `PLUGINS_DIR` et lit chaque `package.json` →
  remplacer par le registre alimenté par `bamz.use()`. Conserver
  `sortPluginByDependencies`.

---

## 4. Base de données

- L'hôte fournit **une connexion** ; openbamz **ne crée pas** la base ni les rôles
  Postgres. Il **initialise les schémas** dans la base fournie :
  - `openbamz` — schéma technique minimal (ce qui reste utile hors registre/comptes) ;
  - les schémas déclarés par les plugins (`graphqlSchemas`).
- À `init()`, pour **chaque plugin enregistré** on exécute son `prepareDatabase`
  **directement et séquentiellement** (dans l'ordre des dépendances) — plus aucun
  déclenchement par trigger DB ni par worker.
- **Disparaît** : la table `openbamz.plugins` comme source de vérité, le
  control-plane (`createDatabase`/`dropDatabase`/`addPlugin`/`removePlugin`/
  `updateHostnameCache`), les comptes/sessions, la base main.
- GraphQL : **une seule instance PostGraphile** sur la base fournie. Les schémas
  exposés = `config.schemas` + union des `graphqlSchemas` des plugins.

---

## 5. Runtime front

- openbamz **ne sert pas** les fichiers du frontend (rôle de l'hôte : Vite,
  `express.static`, etc.).
- openbamz expose :
  - **`bamz-lib`** comme ESM importable, servi par `mount` (repris de
    `src/lib-client`) ;
  - un **middleware d'injection HTML opt-in** `bamz.htmlInjector()` que l'hôte
    branche s'il veut l'injection automatique de `bamz-lib`, du menu et des libs
    front des plugins (`window.BAMZ_PLUGINS`). Logique reprise de
    `src/utils.injectBamz` + `src/pluginManager.middlewareMenuJS`, **sans** la
    résolution d'app (mono-app).
- **Hors périmètre du cœur** : l'UI admin de gestion multi-app
  (`src/open-bamz-front`, `_openbamz_admin.js`, `/plugin_list`, `/settings`). Si
  un besoin d'UI admin subsiste, il sera fourni **par un plugin**, plus tard.

---

## 6. Identité & rôle GraphQL

- L'auth (login, JWT, comptes, sessions) **ne fait plus partie du cœur**.
- Le cœur lit l'identité via le hook `config.identity(req)` fourni par l'hôte, et
  en déduit le **rôle Postgres/GraphQL** appliqué à la requête (mécanisme
  `forceRole` déjà présent dans `graphql.js`).
- L'hôte, ou un plugin (ex. `users`), est responsable de peupler `req.user` /
  `req.jwt` en amont (son propre middleware).
- Un hook `identity` **suffit** ; aucun helper JWT n'est fourni par le cœur dans
  ce design.

---

## 7. Worker & Websocket

- **graphile-worker** : conservé, sur la connexion fournie. Les tâches des plugins
  sont enregistrées à `init()`. `bamz.runTask(name, payload)` remplace
  `runPluginTask`.
- **socket.io** : conservé, **attaché au serveur HTTP de l'hôte** via
  `mount(app, { server })`. Sans `server`, pas de websocket (dégradation propre).

---

## 8. Contrat plugin (forme figée — migration détaillée ultérieure)

> La migration des plugins bundlés est un **chantier séparé**. On fige ici la
> **forme** du contrat mono-app pour que l'API du cœur soit stable.

```js
export default {
  name: "ag-grid",
  depends: ["database"],                 // ordre résolu par sortPluginByDependencies
  async prepareDatabase({ db, logger }) {
    // migrations SQL du plugin dans la base unique
  },
  async init({ db, graphql, logger, identity }) {
    return {
      router,          // Express router monté sous /<name>/
      graphqlSchemas,  // schémas Postgres à exposer
      frontEndLib,     // ESM chargé dans window.BAMZ_PLUGINS (injection opt-in)
      menu,            // entrées de menu (si injection)
      cors,            // en-têtes CORS additionnels
      tasks,           // tâches graphile-worker
    };
  },
};
```

**Différence clé avec l'existant** : le contexte passé à `init` **perd** tout
l'attirail multi-tenant (`contextOfApp`, `hasCurrentPlugin`,
`userLoggedAndHasPlugin`, `appName`, `hostnameCache`…) et devient un contexte
mono-app propre.

---

## 9. Hors périmètre (YAGNI, assumé)

- Multi-tenant, scan de dossiers (`DATA_DIR`, `PLUGINS_DIR`).
- Base main `_openbamz`, comptes, sessions, cache hostname.
- Control-plane piloté par événements DB + création de base/rôles Postgres.
- Auth de cœur (JWT/login).
- UI admin de gestion d'apps.
- **Migration des plugins bundlés** → chantier ultérieur dédié.
- Le serveur historique (`src/`) **n'est pas modifié** par ce chantier.

---

## 10. Séquence de démarrage (récapitulatif)

```
1. createBamz(config)                → instance vierge, rien n'est touché
2. bamz.use(pluginA); bamz.use(pluginB)   → registre alimenté
3. await bamz.init()
     a. tri des plugins par dépendances
     b. init des schémas de base (openbamz)
     c. prepareDatabase() de chaque plugin (ordre deps)
     d. init() de chaque plugin → collecte routers/schemas/tasks/menu/lib
     e. construction de l'instance PostGraphile unique (schémas = base + plugins)
     f. démarrage du worker (+ tâches plugins)
4. await bamz.mount(app, { server })
     a. montage /graphql (+ /graphiql)
     b. montage des routers plugins sous /<name>/
     c. route de service de bamz-lib
     d. socket.io attaché à `server` (si fourni)
5. app.listen()  (responsabilité de l'hôte)
```

---

## 11. Points à trancher en phase de plan

- Format exact accepté par `config.db` (Pool vs objet) et pooling interne.
- Contenu minimal restant du schéma technique `openbamz` une fois comptes/sessions
  retirés (peut-être vide → à confirmer à l'implémentation).
- Forme de distribution de `bamz-lib` (route servie vs fichiers à copier par un
  build hôte).
- Nom du package publié (les exemples utilisent `openbamz-lib` ; le dossier est
  `lib-openbamz/`) — à figer avant publication.
