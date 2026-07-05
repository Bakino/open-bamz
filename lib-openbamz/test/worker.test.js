import { test } from "node:test";
import assert from "node:assert/strict";
import { testConnectionString } from "./helpers/db.js";
import { startWorker, makeRunTask } from "../core/worker.js";

const connectionString = testConnectionString();
const skip = !connectionString ? "TEST_DATABASE_URL non défini" : false;

test("makeRunTask enfile un job traité par le worker", { skip }, async () => {
  let received = null;
  const { runner } = await startWorker({
    connectionString,
    taskList: {
      ping: async (payload) => { received = payload; },
    },
  });
  const runTask = makeRunTask(runner);
  await runTask("ping", { hello: "world" });

  // laisser le temps au worker de traiter le job
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(received, { hello: "world" });
  await runner.stop();
});

test("makeRunTask renvoie une fonction", () => {
  const fakeRunner = { addJob: async () => {} };
  assert.equal(typeof makeRunTask(fakeRunner), "function");
});
