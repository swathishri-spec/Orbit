import "dotenv/config";
import pg from "pg";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { Pool } = pg;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrationPath = resolve(root, "database", "migrations", "001_initial_schema.sql");

function ask(prompt) {
  const interface_ = createInterface({ input: process.stdin, output: process.stdout });
  return interface_.question(prompt).finally(() => interface_.close());
}

function askPassword(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    throw new Error("Run this command in an interactive terminal so the password can be entered privately.");
  }

  return new Promise((resolvePassword, reject) => {
    let password = "";
    const restoreTerminal = () => {
      process.stdin.removeListener("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003" || character === "\u0004") {
          restoreTerminal();
          reject(new Error("Setup cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          restoreTerminal();
          resolvePassword(password);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          if (password.length) {
            password = password.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (character >= " ") {
          password += character;
          process.stdout.write("*");
        }
      }
    };

    process.stdout.write(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("Set DATABASE_URL before creating the administrator.");
  }

  const name = (await ask("Administrator name: ")).trim();
  const email = (await ask("Administrator email: ")).trim().toLowerCase();
  const password = await askPassword("Password (10-256 characters): ");
  const confirmation = await askPassword("Confirm password: ");

  if (!name) throw new Error("Name is required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  if (password.length < 10 || password.length > 256) throw new Error("Password must be between 10 and 256 characters.");
  if (password !== confirmation) throw new Error("Passwords do not match.");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const migration = await readFile(migrationPath, "utf8");
    await pool.query(migration);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["task-management-initial-admin"]);
      const existing = await client.query("SELECT 1 FROM users LIMIT 1");
      if (existing.rowCount) throw new Error("An account already exists. Sign in with an existing administrator account instead.");

      const salt = randomBytes(16);
      const passwordHash = `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
      await client.query(
        "INSERT INTO users (id,name,email,role,password_hash,created_at) VALUES ($1,$2,$3,'admin',$4,$5)",
        [randomUUID(), name, email, passwordHash, new Date().toISOString()],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    console.log(`Administrator account created for ${email}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
