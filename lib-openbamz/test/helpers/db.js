import pg from "pg";

const { Pool } = pg;

// Renvoie un Pool si TEST_DATABASE_URL est défini, sinon null (tests skippés).
export function testPool() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return null;
  return new Pool({ connectionString: url });
}

export function testConnectionString() {
  return process.env.TEST_DATABASE_URL || null;
}
