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
import http from "node:http";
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

const server = http.createServer(app);
await bamz.mount(app, { server }); // websocket activé car server fourni ; appeler mount avant listen
server.listen(3000);
```

> `htmlInjector()` transforme le HTML envoyé via `res.send(...)` (ex. un
> moteur de templates). Il n'intercepte PAS les fichiers servis par
> `express.static` (ceux-ci passent par `res.sendFile`/`res.end`, jamais
> par `res.send`). Un hôte qui sert du HTML statique et a besoin de
> l'injection doit soit rendre/servir ce HTML via `res.send`, soit
> injecter au moment du build.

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
| `watch` | boolean | true | Rechargement à chaud du schéma GraphQL (LISTEN/NOTIFY), activé par défaut. Note : `watch:true` ouvre une connexion LISTEN persistante qui empêche l'arrêt « naturel » du process — passez `watch:false` si vous avez besoin d'un arrêt immédiat (ex. scripts, tests). |
| `debug` | boolean | false | Si `true`, les erreurs GraphQL brutes (y compris les erreurs Postgres) sont renvoyées au client. Sinon, grafserv applique son masquage par défaut. |

## Identité / rôle

Le core ne dérive de `identity(req)` QUE le rôle Postgres (`identity(req).role`),
utilisé pour `pgSettings.role`. Les autres claims éventuels du JWT (ex. un
`userId`, des scopes, etc.) ne sont PAS propagés à `pgSettings`. Un plugin
dont les policies RLS dépendent d'autre chose que le rôle doit gérer
lui-même ces claims (ex. via son propre middleware ou son propre appel à
`identity`).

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

`menu` et `cors` sont acceptés mais pas encore câblés (câblage prévu avec
la migration des plugins).
