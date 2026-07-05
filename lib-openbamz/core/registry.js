function topoSort(entries) {
  const byName = new Map(entries.map((e) => [e.plugin.name, e]));
  const dependents = new Map();
  const inDegree = new Map();

  for (const e of entries) {
    inDegree.set(e.plugin.name, 0);
    dependents.set(e.plugin.name, []);
  }
  for (const e of entries) {
    for (const dep of e.plugin.depends ?? []) {
      if (byName.has(dep)) {
        dependents.get(dep).push(e.plugin.name);
        inDegree.set(e.plugin.name, inDegree.get(e.plugin.name) + 1);
      }
    }
  }

  const queue = [];
  for (const [name, deg] of inDegree) {
    if (deg === 0) queue.push(name);
  }

  const sorted = [];
  while (queue.length) {
    const name = queue.shift();
    sorted.push(byName.get(name));
    for (const dependent of dependents.get(name)) {
      inDegree.set(dependent, inDegree.get(dependent) - 1);
      if (inDegree.get(dependent) === 0) queue.push(dependent);
    }
  }

  if (sorted.length !== entries.length) {
    const stuck = entries
      .filter((e) => !sorted.includes(e))
      .map((e) => e.plugin.name)
      .join(", ");
    throw new Error(`Dépendances circulaires entre plugins : ${stuck}`);
  }
  return sorted;
}

export function createRegistry() {
  const entries = [];
  const names = new Set();

  return {
    use(plugin, options = {}) {
      if (!plugin || typeof plugin.name !== "string" || plugin.name === "") {
        throw new Error("use(plugin): le plugin doit exposer un name (string non vide)");
      }
      if (names.has(plugin.name)) {
        throw new Error(`Plugin déjà enregistré : ${plugin.name}`);
      }
      names.add(plugin.name);
      entries.push({ plugin, options });
    },
    list() {
      return entries.slice();
    },
    resolveOrder() {
      return topoSort(entries.slice());
    },
  };
}
