import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import pg from "pg";

const { Pool } = pg;
if (!process.env.TEST_DATABASE_URL) throw new Error("bootstrap.test.js requires TEST_DATABASE_URL.");
process.env.NODE_ENV = "production";
process.env.INITIAL_ADMIN_TOKEN = "bootstrap-test-token-that-is-long-enough-12345";
const schema = `orbit_bootstrap_${randomUUID().replaceAll("-", "")}`;
const schemaAdmin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
await schemaAdmin.query(`CREATE SCHEMA "${schema}"`);
const databaseUrl = new URL(process.env.TEST_DATABASE_URL);
databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
process.env.DATABASE_URL = databaseUrl.toString();

const { createApp } = await import("../src/server/app.js");
const { db } = await import("../src/server/db.js");
const server = createApp().listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.end();
  await schemaAdmin.query(`DROP SCHEMA "${schema}" CASCADE`);
  await schemaAdmin.end();
});

async function request(path, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, payload: await response.json(), response };
}

test("bootstrap status is private to no-store and a wrong key is rate limited without details", async () => {
  const status = await request("/bootstrap/status");
  assert.equal(status.status, 200);
  assert.deepEqual(status.payload, { setupAvailable: true });
  assert.equal(status.response.headers.get("cache-control"), "no-store");

  const wrongKey = { name: "Wrong Key", email: "wrong@example.test", password: "ValidPassword1" };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await request("/bootstrap/admin", { method: "POST", body: wrongKey, headers: { "X-Forwarded-For": "198.51.100.20", "X-Orbit-Bootstrap-Token": "wrong" } });
    assert.equal(result.status, 403);
    assert.deepEqual(result.payload, { error: "Administrator setup is unavailable." });
  }
  const limited = await request("/bootstrap/admin", { method: "POST", body: wrongKey, headers: { "X-Forwarded-For": "198.51.100.20", "X-Orbit-Bootstrap-Token": "wrong" } });
  assert.equal(limited.status, 429);
  assert.equal(limited.payload.error, "Too many attempts. Please wait and try again.");
});

test("concurrent valid setup requests create exactly one admin and disable setup", async () => {
  const body = { name: "First Admin", email: "admin@example.test", password: "ValidPassword1" };
  const headers = { "X-Orbit-Bootstrap-Token": process.env.INITIAL_ADMIN_TOKEN, "X-Forwarded-For": "198.51.100.21" };
  const results = await Promise.all([
    request("/bootstrap/admin", { method: "POST", body, headers }),
    request("/bootstrap/admin", { method: "POST", body, headers: { ...headers, "X-Forwarded-For": "198.51.100.22" } }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  assert.equal(results.find((result) => result.status === 409).payload.error, "Workspace setup has already been completed.");

  const status = await request("/bootstrap/status");
  assert.deepEqual(status.payload, { setupAvailable: false });
  const login = await request("/auth/login", { method: "POST", body: { email: body.email, password: body.password } });
  assert.equal(login.status, 200);
});
