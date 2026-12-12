import { Pool } from "pg";
import { readSeedFile, writeDatabaseToPgClient } from "../lib/agent/db";

async function main() {
  const connectionString =
    process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();

  if (!connectionString) {
    console.error(
      "Missing DIRECT_URL or DATABASE_URL environment variable. Aborting seed."
    );
    process.exit(1);
  }

  const seedData = await readSeedFile();
  const isLocalhost =
    connectionString.includes("localhost") ||
    connectionString.includes("127.0.0.1");

  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10_000,
    ...(isLocalhost ? {} : { ssl: { rejectUnauthorized: false } }),
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Idempotent seed: ON CONFLICT DO NOTHING, never resets or overwrites existing rows
    await writeDatabaseToPgClient(client, seedData, {
      replaceExisting: false,
    });
    await client.query("COMMIT");
    console.log(
      `Idempotent seed completed for ${seedData.students.length} personas (${seedData.students.map((s) => s.studentId).join(", ")}).`
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Seed failed:",
      error instanceof Error ? error.message : "Unknown database error"
    );
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
