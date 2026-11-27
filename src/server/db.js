import "dotenv/config";
import pg from "pg";
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateRuntime } from "./runtime.js";
const {
  Pool,
  types
} = pg;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const migrationDirectory = resolve(root, "database", "migrations");
validateRuntime();
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to connect to PostgreSQL.");
}
types.setTypeParser(20, Number);
types.setTypeParser(1700, Number);
export const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  enableChannelBinding: true,
});
const transactionContext = new AsyncLocalStorage();
const poolQuery = db.query.bind(db);
db.query = (...args) => {
  const client = transactionContext.getStore();
  return client ? client.query(...args) : poolQuery(...args);
};
db.transaction = async callback => {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await transactionContext.run(client, callback);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};
export const now = () => new Date().toISOString();
export const id = () => randomUUID();
const statuses = [["todo", "To Do", 0], ["in_progress", "In Progress", 1], ["in_review", "In Review", 2], ["changes_requested", "Changes Requested", 3], ["approved", "Approved", 4], ["completed", "Completed", 5]];
const defaultRules = [["To Do", "In Progress", "employee"], ["In Progress", "In Progress", "employee"], ["In Progress", "In Review", "employee"], ["Changes Requested", "In Progress", "employee"], ["Changes Requested", "In Review", "employee"], ["In Review", "Changes Requested", "team_lead"], ["In Review", "Approved", "team_lead"], ["Approved", "Completed", "team_lead"]];
export async function seedDatabase() {
  await db.transaction(async () => {
    for (const [code, label, sortOrder] of statuses) {
      await db.query("INSERT INTO task_statuses (code,label,sort_order) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING", [code, label, sortOrder]);
    }
    for (const [fromStatus, toStatus, actorRole] of defaultRules) {
      await db.query("INSERT INTO workflow_rules (from_status,to_status,actor_role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [fromStatus, toStatus, actorRole]);
    }
    if (process.env.NODE_ENV !== "test") return;
    const existingUsers = await db.query("SELECT 1 FROM users LIMIT 1");
    if (existingUsers.rowCount) return;
    const timestamp = now();
    const addUser = (...params) => db.query("INSERT INTO users (id,name,email,role,password_hash,created_at) VALUES ($1,$2,$3,$4,$5,$6)", params);
    const addDepartment = (...params) => db.query("INSERT INTO departments (id,name,created_at) VALUES ($1,$2,$3)", params);
    const addTeam = (...params) => db.query("INSERT INTO teams (id,department_id,name,created_at) VALUES ($1,$2,$3,$4)", params);
    const addLead = (...params) => db.query("INSERT INTO team_leads (team_id,user_id) VALUES ($1,$2)", params);
    const addMember = (...params) => db.query("INSERT INTO team_members (team_id,user_id,reporting_lead_id) VALUES ($1,$2,$3)", params);
    const addProject = (...params) => db.query("INSERT INTO projects (id,team_id,name,description,created_by,created_at) VALUES ($1,$2,$3,$4,$5,$6)", params);
    const addTask = (...params) => db.query(`INSERT INTO tasks
      (id,team_id,project_id,title,description,deliverables,priority,start_date,deadline,estimated_hours,created_by,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, params);
    const addAssignee = (...params) => db.query("INSERT INTO task_assignees (task_id,employee_id,status,progress,assigned_at,last_activity_at) VALUES ($1,$2,$3,$4,$5,$6)", params);
    const addHistory = (...params) => db.query(`INSERT INTO status_history
      (id,task_id,employee_id,actor_id,from_status,to_status,note,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, params);
    const leadId = id(),
      employeeOne = id(),
      employeeTwo = id(),
      adminId = id();
    const departmentId = id(),
      teamId = id(),
      projectId = id(),
      taskId = id();
    const pass = process.env.DEMO_PASSWORD;
    if (!pass) throw new Error("DEMO_PASSWORD must be set when running integration tests.");
    const hash = password => {
      const salt = randomBytes(16);
      return `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
    };
    await addUser(adminId, "Avery Morgan", "admin@orbit.local", "admin", hash(pass), timestamp);
    await addUser(leadId, "Jordan Lee", "lead@orbit.local", "team_lead", hash(pass), timestamp);
    await addUser(employeeOne, "Sam Rivera", "sam@orbit.local", "employee", hash(pass), timestamp);
    await addUser(employeeTwo, "Taylor Chen", "taylor@orbit.local", "employee", hash(pass), timestamp);
    await addDepartment(departmentId, "Product & Design", timestamp);
    await addTeam(teamId, departmentId, "Product Team", timestamp);
    await addLead(teamId, leadId);
    await addMember(teamId, employeeOne, leadId);
    await addMember(teamId, employeeTwo, leadId);
    await addProject(projectId, teamId, "Q4 Workspace Refresh", "Improve the team workspace experience.", leadId, timestamp);
    await addTask(taskId, teamId, projectId, "Map the onboarding journey", "Document the current onboarding experience and identify the biggest friction points.", "Journey map, prioritized friction list", "High", timestamp.slice(0, 10), new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), 6, leadId, timestamp, timestamp);
    await addAssignee(taskId, employeeOne, "In Progress", 35, timestamp, timestamp);
    await addHistory(id(), taskId, employeeOne, leadId, "", "To Do", "Task assigned", timestamp);
    await addHistory(id(), taskId, employeeOne, leadId, "To Do", "In Progress", "Seeded demo task", timestamp);
  });
}
async function initializeDatabase() {
  const client = await db.connect();
  let migrationLockHeld = false;
  try {
    await client.query("SELECT pg_advisory_lock($1::bigint)", [842071885]);
    migrationLockHeld = true;
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`);
    const migrations = (await readdir(migrationDirectory, { withFileTypes: true }))
      .filter(file => file.isFile() && /^\d+_[\w-]+\.sql$/.test(file.name))
      .map(file => file.name)
      .sort();
    for (const version of migrations) {
      const applied = await client.query("SELECT 1 FROM schema_migrations WHERE version=$1", [version]);
      if (applied.rowCount) continue;
      const migration = await readFile(resolve(migrationDirectory, version), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(migration);
        await client.query("INSERT INTO schema_migrations (version,applied_at) VALUES ($1,$2)", [version, now()]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    if (migrationLockHeld) await client.query("SELECT pg_advisory_unlock($1::bigint)", [842071885]);
    client.release();
  }
  await seedDatabase();
}
await initializeDatabase();
