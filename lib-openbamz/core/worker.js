import { run } from "graphile-worker";

export async function startWorker({ connectionString, taskList }) {
  const runner = await run({
    connectionString,
    concurrency: 5,
    noHandleSignals: true,
    taskList: taskList ?? {},
  });
  return {
    runner,
    addJob: (name, payload) => runner.addJob(name, payload),
  };
}

export function makeRunTask(runner) {
  return (name, payload) => runner.addJob(name, payload);
}
