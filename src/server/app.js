import express from "express";
import multer from "multer";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { db, id, now } from "./db.js";
import { rankFocusAssignments } from "./focus.js";
import { BriefPlannerError, generateBriefTaskPlan, MAX_BRIEF_LENGTH, MAX_BRIEF_SUBTASKS, MAX_BRIEF_TASKS } from "./services/brief-task-planner.js";
import { hostedDemo } from "./runtime.js";
import { limitRequests } from "./rate-limit.js";
function parameterize(sql) {
  let index = 0;
  return sql.replace(/\$\d+/g, () => `$${++index}`);
}
const query = (sql, ...params) => db.query(parameterize(sql), params);
const get = async (sql, ...params) => (await query(sql, ...params)).rows[0];
const all = async (sql, ...params) => (await query(sql, ...params)).rows;
const run = async (sql, ...params) => query(sql, ...params);
const uploadDirectory = resolve(process.env.UPLOADS_PATH || "data/uploads");
const frontendDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../..", "dist");
mkdirSync(uploadDirectory, {
  recursive: true
});
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadDirectory),
    filename: (_req, _file, callback) => callback(null, `${randomBytes(18).toString("hex")}${extname(_file.originalname).slice(0, 12)}`)
  }),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 5
  }
});
const hashPassword = password => {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
};
const verifyPassword = (password, stored) => {
  if (stored.startsWith("plain:")) return !hostedDemo && password === stored.slice(6);
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};
const roleLabels = {
  admin: "Administrator",
  team_lead: "Team Lead",
  employee: "Employee"
};
const statuses = ["To Do", "In Progress", "In Review", "Changes Requested", "Approved", "Completed"];
const priorities = ["Low", "Medium", "High", "Urgent"];
const blockerReasons = ["Unclear brief", "Waiting on someone", "Technical issue", "Other"];
const noRecentUpdatesDays = Number(process.env.NO_RECENT_UPDATES_DAYS || 3);
if (!Number.isInteger(noRecentUpdatesDays) || noRecentUpdatesDays < 1 || noRecentUpdatesDays > 365) {
  throw new Error("NO_RECENT_UPDATES_DAYS must be a whole number between 1 and 365.");
}
const validDate = value => value == null || value === "" || typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
function getCookie(req, name) {
  const part = (req.headers.cookie || "").split(";").map(item => item.trim()).find(item => item.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : null;
}
const sessionCookieName = () => process.env.NODE_ENV === "production" ? "__Host-orbit_session" : "orbit_session";
async function notify(recipientId, taskId, kind, message) {
  await run(`INSERT INTO notifications (id,recipient_id,task_id,kind,message,created_at)
    VALUES ($1,$2,$3,$4,$5,$6)`, id(), recipientId, taskId, kind, message, now());
}
async function getManagedTeamIds(user) {
  if (user.role === "admin") return (await all("SELECT id FROM teams")).map(row => row.id);
  if (user.role === "team_lead") {
    return (await all("SELECT team_id AS id FROM team_leads WHERE user_id = $1", user.id)).map(row => row.id);
  }
  return (await all("SELECT team_id AS id FROM team_members WHERE user_id = $1", user.id)).map(row => row.id);
}
async function canManageTeam(user, teamId) {
  if (user.role === "admin") return Boolean(await get("SELECT 1 FROM teams WHERE id = $1", teamId));
  if (user.role !== "team_lead") return false;
  return Boolean(await get("SELECT 1 FROM team_leads WHERE team_id = $1 AND user_id = $2", teamId, user.id));
}
async function canAccessTask(user, taskId) {
  const task = await get("SELECT id,team_id FROM tasks WHERE id = $1", taskId);
  if (!task) return false;
  if (user.role === "admin" || (await canManageTeam(user, task.team_id))) return true;
  return Boolean(await get("SELECT 1 FROM task_assignees WHERE task_id = $1 AND employee_id = $2", taskId, user.id));
}
async function requireAuth(req, res, next) {
  const token = getCookie(req, sessionCookieName());
  if (!token) return res.status(401).json({
    error: "Sign in to continue."
  });
  const session = await get(`SELECT users.id,users.name,users.email,users.role
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token = $1 AND sessions.expires_at > $2`, token, now());
  if (!session) return res.status(401).json({
    error: "Your session has expired. Sign in again."
  });
  req.user = session;
  req.sessionToken = token;
  next();
}
function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({
    error: "You do not have permission to perform this action."
  });
}
async function taskRow(taskId, employeeId = null, blockerEmployeeId = employeeId) {
  const taskParameter = blockerEmployeeId ? "$2" : "$1";
  const blockerEmployeeFilter = blockerEmployeeId ? " AND b.employee_id = $1" : "";
  const row = await get(`SELECT t.*,p.name AS project_name,teams.name AS team_name,
      creators.name AS creator_name,
      (SELECT COUNT(*) FROM task_assignees a WHERE a.task_id = t.id) AS assignee_count,
      (SELECT COUNT(*) FROM task_assignees a WHERE a.task_id = t.id AND a.status = 'Completed') AS completed_count,
      (SELECT COUNT(*) FROM task_blockers b WHERE b.task_id = t.id AND b.resolved_at IS NULL${blockerEmployeeFilter}) AS open_blocker_count
    FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
    JOIN teams ON teams.id = t.team_id JOIN users creators ON creators.id = t.created_by
    WHERE t.id = ${taskParameter}`, ...(blockerEmployeeId ? [blockerEmployeeId, taskId] : [taskId]));
  if (!row) return null;
  row.open_blocker_count = Number(row.open_blocker_count);
  row.assignees = await all(`SELECT u.id,u.name,u.email,a.status,a.progress
    FROM task_assignees a JOIN users u ON u.id = a.employee_id WHERE a.task_id = $1 ORDER BY u.name`, taskId);
  row.status = row.assignees.length && row.completed_count === row.assignees.length ? "Completed" : row.assignees.some(assignee => assignee.status === "In Review") ? "In Review" : row.assignees.some(assignee => assignee.status === "Changes Requested") ? "Changes Requested" : row.assignees.some(assignee => ["In Progress", "Completed"].includes(assignee.status)) ? "In Progress" : "To Do";
  row.progress = row.assignees.length ? Math.round(row.assignees.reduce((sum, assignee) => sum + assignee.progress, 0) / row.assignees.length) : 0;
  const viewerAssignment = employeeId ? row.assignees.find(assignee => assignee.id === employeeId) : null;
  row.viewer_status = viewerAssignment?.status ?? row.status;
  if (viewerAssignment) row.progress = viewerAssignment.progress;
  return row;
}
async function getFocusToday(employeeId) {
  const assignments = await all(`SELECT t.id,t.title,t.description,t.deadline,t.priority,t.created_at,t.team_id,
      p.name AS project_name,teams.name AS team_name,a.status AS assignment_status,a.progress,
      EXISTS (SELECT 1 FROM task_blockers b
        WHERE b.task_id=t.id AND b.employee_id=a.employee_id AND b.resolved_at IS NULL) AS has_open_blocker
    FROM task_assignees a
    JOIN tasks t ON t.id=a.task_id
    JOIN teams ON teams.id=t.team_id
    LEFT JOIN projects p ON p.id=t.project_id
    WHERE a.employee_id=$1
      AND a.status NOT IN ('Completed','In Review','Approved')`, employeeId);
  return rankFocusAssignments(assignments);
}
async function getOpenBlockers(teamIds) {
  if (!teamIds.length) return [];
  return all(`SELECT b.id,b.task_id,b.employee_id,b.reason,b.note,b.raised_at,
      t.title AS task_title,t.priority,t.deadline,t.team_id,u.name AS employee_name
    FROM task_blockers b
    JOIN tasks t ON t.id=b.task_id
    JOIN users u ON u.id=b.employee_id
    WHERE b.resolved_at IS NULL
      AND t.team_id IN (${teamIds.map(() => "$1").join(",")})
      AND EXISTS (SELECT 1 FROM task_assignees a
        WHERE a.task_id=b.task_id AND a.employee_id=b.employee_id)
    ORDER BY b.raised_at ASC,b.id ASC`, ...teamIds);
}
async function getNoRecentUpdates(teamIds) {
  if (!teamIds.length) return [];
  const cutoff = new Date(Date.now() - noRecentUpdatesDays * 24 * 60 * 60 * 1000).toISOString();
  return all(`SELECT t.id AS task_id,t.title AS task_title,t.priority,t.deadline,t.team_id,
      a.employee_id,a.status,a.assigned_at,a.last_activity_at,u.name AS employee_name
    FROM task_assignees a
    JOIN tasks t ON t.id=a.task_id
    JOIN users u ON u.id=a.employee_id
    WHERE t.team_id IN (${teamIds.map(() => "$1").join(",")})
      AND a.status IN ('To Do','In Progress')
      AND a.last_activity_at <= $1
      AND NOT EXISTS (SELECT 1 FROM task_blockers b
        WHERE b.task_id=t.id AND b.employee_id=a.employee_id AND b.resolved_at IS NULL)
    ORDER BY a.last_activity_at ASC,t.id ASC,a.employee_id ASC`, ...teamIds, cutoff);
}
async function notifyTeamLead(teamId, taskId, kind, message) {
  const leads = await all("SELECT user_id FROM team_leads WHERE team_id = $1", teamId);
  for (const lead of leads) await notify(lead.user_id, taskId, kind, message);
}
async function recordBlockerEvent(blocker, eventType, actorId, note, timestamp = now()) {
  await run(`INSERT INTO task_blocker_events
    (id,blocker_id,task_id,employee_id,actor_id,event_type,reason,note,created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  id(), blocker.id, blocker.task_id, blocker.employee_id, actorId, eventType, blocker.reason, note, timestamp);
}
async function resolveOpenBlocker(blocker, actorId, resolutionNote, timestamp = now()) {
  const resolved = await get(`UPDATE task_blockers
    SET resolved_at=$1,resolved_by=$2,resolution_note=$3
    WHERE id=$4 AND resolved_at IS NULL
    RETURNING *`, timestamp, actorId, resolutionNote, blocker.id);
  if (!resolved) return null;
  await recordBlockerEvent(resolved, "resolved", actorId, resolutionNote, timestamp);
  if (actorId === blocker.employee_id) {
    await touchAssignment(blocker.task_id, blocker.employee_id, timestamp);
  } else {
    const task = await get("SELECT title FROM tasks WHERE id=$1", blocker.task_id);
    if (task) await notify(blocker.employee_id, blocker.task_id, "blocker_resolved", `A blocker on “${task.title}” was resolved.`);
  }
  return resolved;
}
async function transitionAllowed(fromStatus, toStatus, role) {
  return Boolean(await get(`SELECT 1 FROM workflow_rules
    WHERE from_status=$1 AND to_status=$2 AND actor_role=$3`, fromStatus, toStatus, role));
}
async function recordTransition(taskId, employeeId, actorId, fromStatus, toStatus, note = "") {
  await run(`INSERT INTO status_history
    (id,task_id,employee_id,actor_id,from_status,to_status,note,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, id(), taskId, employeeId, actorId, fromStatus, toStatus, note, now());
  await run("UPDATE task_assignees SET status = $1 WHERE task_id = $2 AND employee_id = $3", toStatus, taskId, employeeId);
  await run("UPDATE tasks SET updated_at=$1 WHERE id=$2", now(), taskId);
  if (toStatus === "In Progress") {
    await run("UPDATE task_assignees SET progress = GREATEST(progress, 10) WHERE task_id = $1 AND employee_id = $2", taskId, employeeId);
  }
  if (toStatus === "Completed") {
    await run("UPDATE task_assignees SET progress = 100 WHERE task_id = $1 AND employee_id = $2", taskId, employeeId);
  }
  if (actorId === employeeId) await touchAssignment(taskId, employeeId);
}
async function touchAssignment(taskId, employeeId, timestamp = now()) {
  await run("UPDATE task_assignees SET last_activity_at=$1 WHERE task_id=$2 AND employee_id=$3", timestamp, taskId, employeeId);
}
function getAssignedEmployee(user, taskId, requestedEmployeeId) {
  if (user.role === "employee") return user.id;
  return requestedEmployeeId;
}
async function validateAssignmentScope(teamId, employeeIds) {
  if (!Array.isArray(employeeIds) || employeeIds.length < 1) return "Assign the task to at least one employee.";
  if (new Set(employeeIds).size !== employeeIds.length) return "Each employee can only be assigned once.";
  for (const employeeId of employeeIds) {
    if (!(await get("SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $1", teamId, employeeId))) return "Every assignee must be an employee in this team.";
  }
  return null;
}

async function insertTaskRecord({ teamId, projectId, title, description, deliverables, priority, startDate = null, deadline, estimatedHours = 0, assigneeIds, parentTaskId = null, createdBy, timestamp }) {
  const taskId = id();
  await run(`INSERT INTO tasks
    (id,team_id,project_id,title,description,deliverables,priority,start_date,deadline,estimated_hours,parent_task_id,created_by,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
  taskId, teamId, projectId, title, description, deliverables, priority, startDate, deadline, estimatedHours, parentTaskId, createdBy, timestamp, timestamp);
  for (const employeeId of assigneeIds) {
    await run("INSERT INTO task_assignees (task_id,employee_id,assigned_at,last_activity_at) VALUES ($1,$2,$3,$4)", taskId, employeeId, timestamp, timestamp);
    await recordTransition(taskId, employeeId, createdBy, "", "To Do", "Task assigned");
  }
  return taskId;
}

function normalizeTaskDrafts(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_BRIEF_TASKS) {
    throw new DraftValidationError(`Select between 1 and ${MAX_BRIEF_TASKS} tasks to create.`);
  }
  const cleanText = (input, field, max, required = false) => {
    if (typeof input !== "string" || input.length > max || required && !input.trim()) {
      throw new DraftValidationError(`${field} is required and must be no more than ${max} characters.`);
    }
    return input.trim();
  };
  return value.map((draft, index) => {
    const number = index + 1;
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw new DraftValidationError(`Task ${number} is invalid.`);
    const keys = ["title", "description", "deliverables", "priority", "deadline", "assigneeIds", "subtasks", "clarifications", "dateWarnings"];
    if (Object.keys(draft).some((key) => !keys.includes(key))) throw new DraftValidationError(`Task ${number} contains unsupported fields.`);
    if (!priorities.includes(draft.priority)) throw new DraftValidationError(`Task ${number} has an invalid priority.`);
    const deadline = draft.deadline === "" ? null : draft.deadline;
    if (!validDate(deadline)) throw new DraftValidationError(`Task ${number} has an invalid deadline.`);
    if (!Array.isArray(draft.assigneeIds) || draft.assigneeIds.length < 1 || draft.assigneeIds.length > 100) {
      throw new DraftValidationError(`Choose at least one assignee for task ${number}.`);
    }
    if (!Array.isArray(draft.subtasks) || draft.subtasks.length > MAX_BRIEF_SUBTASKS) {
      throw new DraftValidationError(`Task ${number} has too many subtasks.`);
    }
    const subtasks = draft.subtasks.map((subtask, subtaskIndex) => {
      if (!subtask || typeof subtask !== "object" || Array.isArray(subtask)
        || Object.keys(subtask).some((key) => !["title", "description"].includes(key))) {
        throw new DraftValidationError(`Subtask ${subtaskIndex + 1} of task ${number} is invalid.`);
      }
      return {
        title: cleanText(subtask.title, `Subtask ${subtaskIndex + 1} title`, 160, true),
        description: cleanText(subtask.description, `Subtask ${subtaskIndex + 1} description`, 2000),
      };
    });
    const notes = (items, field, maxItems) => {
      if (items === undefined) return [];
      if (!Array.isArray(items) || items.length > maxItems) throw new DraftValidationError(`Task ${number} has invalid ${field}.`);
      return items.map((item) => cleanText(item, `${field} entry`, 240, true));
    };
    const clarifications = notes(draft.clarifications, "clarifications", 8);
    const dateWarnings = notes(draft.dateWarnings, "date warnings", 5);
    const annotatedDescription = [
      cleanText(draft.description, `Task ${number} description`, 4000),
      ...(clarifications.length ? [`Needs clarification:\n${clarifications.map((item) => `- ${item}`).join("\n")}`] : []),
      ...(dateWarnings.length ? [`Date warnings:\n${dateWarnings.map((item) => `- ${item}`).join("\n")}`] : []),
    ].filter(Boolean).join("\n\n");
    if (annotatedDescription.length > 8000) throw new DraftValidationError(`Task ${number} description and review notes cannot exceed 8,000 characters.`);
    return {
      title: cleanText(draft.title, `Task ${number} title`, 160, true),
      description: annotatedDescription,
      deliverables: cleanText(draft.deliverables, `Task ${number} deliverables`, 5000),
      priority: draft.priority,
      deadline,
      assigneeIds: draft.assigneeIds,
      subtasks,
      clarifications,
      dateWarnings,
    };
  });
}

class DraftValidationError extends Error {}
class BriefBatchNotificationError extends Error {}

async function sendBriefBatchNotifications(idempotencyKey, userId) {
  try {
    await db.transaction(async () => {
      const batch = await get(`SELECT result_json,notifications_sent_at
        FROM brief_plan_batches WHERE idempotency_key=$1 AND created_by=$2 FOR UPDATE`, idempotencyKey, userId);
      if (!batch) throw new BriefBatchNotificationError();
      if (batch.notifications_sent_at) return;
      const taskIds = batch.result_json?.taskIds || [];
      const assignments = await all(`SELECT t.id,t.title,a.employee_id
        FROM tasks t JOIN task_assignees a ON a.task_id=t.id
        WHERE t.id = ANY($1) ORDER BY t.created_at,t.id,a.employee_id`, taskIds);
      for (const assignment of assignments) {
        await notify(assignment.employee_id, assignment.id, "assignment", `You were assigned “${assignment.title}”.`);
      }
      await run("UPDATE brief_plan_batches SET notifications_sent_at=$1 WHERE idempotency_key=$2", now(), idempotencyKey);
    });
  } catch {
    throw new BriefBatchNotificationError();
  }
}

export function createApp({ planBrief = generateBriefTaskPlan } = {}) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'");
    next();
  });
  app.use(express.json({
    limit: "1mb"
  }));
  app.get("/api/health", (_req, res) => res.json({
    ok: true
  }));
  const loginLimit = limitRequests({ scope: "login", max: 8, windowMs: 15 * 60 * 1000, account: (req) => req.body?.email });
  const passwordLimit = limitRequests({ scope: "password", max: 6, windowMs: 15 * 60 * 1000 });
  const bootstrapLimit = limitRequests({ scope: "bootstrap", max: 5, windowMs: 60 * 60 * 1000 });
  app.get("/api/bootstrap/status", async (_req, res) => {
    const configuredToken = process.env.INITIAL_ADMIN_TOKEN || "";
    const hasUsers = Boolean(await get("SELECT 1 FROM users LIMIT 1"));
    res.setHeader("Cache-Control", "no-store");
    res.json({ setupAvailable: configuredToken.length >= 32 && !hasUsers });
  });
  app.post("/api/auth/login", loginLimit, async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const user = await get("SELECT * FROM users WHERE email = $1", email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({
        error: "Email or password is incorrect."
      });
    }
    if (!hostedDemo && user.password_hash.startsWith("plain:")) {
      await run("UPDATE users SET password_hash=$1 WHERE id=$2 AND password_hash=$3", hashPassword(password), user.id, user.password_hash);
    }
    const token = randomBytes(32).toString("hex");
    await run("INSERT INTO sessions (token,user_id,expires_at) VALUES ($1,$2,$3)", token, user.id, new Date(Date.now() + 7 * 86400000).toISOString());
    const secureCookie = process.env.NODE_ENV === "production" ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${sessionCookieName()}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secureCookie}`);
    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      role_label: roleLabels[user.role]
    });
  });
  app.post("/api/auth/logout", async (req, res) => {
    const token = getCookie(req, sessionCookieName());
    if (token) await run("DELETE FROM sessions WHERE token = $1", token);
    res.setHeader("Set-Cookie", `${sessionCookieName()}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
    res.json({
      ok: true
    });
  });
  app.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({
      ...req.user,
      role_label: roleLabels[req.user.role], hosted_demo: hostedDemo
    });
  });
  app.post("/api/bootstrap/admin", bootstrapLimit, async (req, res) => {
    const bootstrapToken = String(req.get("x-orbit-bootstrap-token") || req.body?.token || "");
    const configuredToken = process.env.INITIAL_ADMIN_TOKEN || "";
    const tokenMatches = configuredToken.length >= 32 && bootstrapToken.length === configuredToken.length
      && timingSafeEqual(Buffer.from(bootstrapToken), Buffer.from(configuredToken));
    const { name, email, password } = req.body || {};
    if (!tokenMatches) return res.status(403).json({ error: "Administrator setup is unavailable." });
    if (!String(name || "").trim() || !String(email || "").trim()) return res.status(400).json({ error: "Name and email are required." });
    if (String(password || "").length < 10 || String(password).length > 256) return res.status(400).json({ error: "Password must be between 10 and 256 characters." });
    try {
      await db.transaction(async () => {
        await run("SELECT pg_advisory_xact_lock(hashtext($1))", "orbit-initial-admin");
        if (await get("SELECT 1 FROM users LIMIT 1")) throw new Error("bootstrap-disabled");
        await run("INSERT INTO users (id,name,email,role,password_hash,created_at) VALUES ($1,$2,$3,'admin',$4,$5)", id(), String(name).trim(), String(email).trim().toLowerCase(), hashPassword(password), now());
      });
    } catch (error) {
      if (error.message === "bootstrap-disabled" || error.code === "23505") return res.status(409).json({ error: "Workspace setup has already been completed." });
      throw error;
    }
    res.status(201).json({ ok: true });
  });
  app.use("/api", requireAuth);
  app.post("/api/auth/password", passwordLimit, async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || "");
    const password = String(req.body?.password || "");
    if (password.length < 10 || password.length > 256) return res.status(400).json({ error: "Password must be between 10 and 256 characters." });
    const user = await get("SELECT password_hash FROM users WHERE id=$1", req.user.id);
    if (!user || !verifyPassword(currentPassword, user.password_hash)) return res.status(401).json({ error: "Current password is incorrect." });
    await db.transaction(async () => {
      await run("UPDATE users SET password_hash=$1 WHERE id=$2", hashPassword(password), req.user.id);
      await run("DELETE FROM sessions WHERE user_id=$1 AND token<>$2", req.user.id, req.sessionToken);
    });
    res.json({ ok: true });
  });
  app.get("/api/organization", async (req, res) => {
    const teamIds = await getManagedTeamIds(req.user);
    const teams = teamIds.length ? await all(`SELECT teams.id,teams.name,teams.department_id,departments.name AS department_name
      FROM teams JOIN departments ON departments.id = teams.department_id
      WHERE teams.id IN (${teamIds.map(() => "$1").join(",")}) ORDER BY departments.name,teams.name`, ...teamIds) : [];
    res.json({
      departments: req.user.role === "admin" ? await all("SELECT * FROM departments ORDER BY name") : [],
      teams,
      employees: teamIds.length ? await all(`SELECT DISTINCT u.id,u.name,u.email,tm.team_id,tm.reporting_lead_id
        FROM team_members tm JOIN users u ON u.id = tm.user_id
        WHERE tm.team_id IN (${teamIds.map(() => "$1").join(",")}) ORDER BY u.name`, ...teamIds) : [],
      leads: req.user.role === "admin" ? await all("SELECT id,name,email FROM users WHERE role='team_lead' ORDER BY name") : [],
      teamLeads: teamIds.length ? await all(`SELECT tl.team_id,u.id,u.name FROM team_leads tl
        JOIN users u ON u.id=tl.user_id WHERE tl.team_id IN (${teamIds.map(() => "$1").join(",")})
        ORDER BY u.name`, ...teamIds) : []
    });
  });
  app.post("/api/departments", requireRole("admin"), async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({
      error: "Department name is required."
    });
    const departmentId = id();
    try {
      await run("INSERT INTO departments (id,name,created_at) VALUES ($1,$2,$3)", departmentId, name, now());
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({
        error: "That department already exists."
      });
      throw error;
    }
    res.status(201).json({
      id: departmentId,
      name
    });
  });
  app.delete("/api/departments/:departmentId", requireRole("admin"), async (req, res) => {
    const result = await db.transaction(async () => {
      const department = await get("SELECT id FROM departments WHERE id=$1 FOR UPDATE", req.params.departmentId);
      if (!department) return "not_found";
      if (await get("SELECT 1 FROM teams WHERE department_id=$1 LIMIT 1", req.params.departmentId)) return "has_teams";
      await run("DELETE FROM departments WHERE id=$1", req.params.departmentId);
      return "deleted";
    });
    if (result === "not_found") return res.status(404).json({
      error: "Department not found."
    });
    if (result === "has_teams") return res.status(409).json({
      error: "This department has teams. Remove its teams before deleting it."
    });
    res.status(204).end();
  });
  app.post("/api/teams", requireRole("admin"), async (req, res) => {
    const {
      departmentId,
      name,
      leadId
    } = req.body || {};
    if (!departmentId || !String(name || "").trim()) return res.status(400).json({
      error: "Department and team name are required."
    });
    const lead = await get("SELECT id FROM users WHERE id=$1 AND role='team_lead'", leadId);
    if (!(await get("SELECT 1 FROM departments WHERE id=$1", departmentId)) || !lead) {
      return res.status(400).json({
        error: "Choose an existing department and a Team Lead account."
      });
    }
    const teamId = id();
    await run("INSERT INTO teams (id,department_id,name,created_at) VALUES ($1,$2,$3,$4)", teamId, departmentId, String(name).trim(), now());
    await run("INSERT INTO team_leads (team_id,user_id) VALUES ($1,$2)", teamId, leadId);
    res.status(201).json({
      id: teamId,
      name: String(name).trim()
    });
  });
  app.post("/api/users", requireRole("admin"), async (req, res) => {
    const {
      name,
      email,
      password,
      role,
      teamId,
      reportingLeadId
    } = req.body || {};
    if (!String(name || "").trim() || !String(email || "").trim() || String(password || "").length < 10 || String(password).length > 256) {
      return res.status(400).json({
        error: "Name, email, and a password between 10 and 256 characters are required."
      });
    }
    if (!["team_lead", "employee"].includes(role)) return res.status(400).json({
      error: "Choose Team Lead or Employee."
    });
    if (role === "employee" && !(await get("SELECT 1 FROM teams WHERE id=$1", teamId))) {
      return res.status(400).json({
        error: "Employees must be added to an existing team."
      });
    }
    if (role === "employee" && !(await get("SELECT 1 FROM team_leads WHERE team_id=$1", teamId))) {
      return res.status(400).json({
        error: "Add a Team Lead to this team before adding employees."
      });
    }
    if (role === "employee" && reportingLeadId && !(await get("SELECT 1 FROM team_leads WHERE team_id=$1 AND user_id=$2", teamId, reportingLeadId))) {
      return res.status(400).json({
        error: "The reporting Team Lead must be assigned to this team."
      });
    }
    const userId = id();
    try {
      await run("INSERT INTO users (id,name,email,role,password_hash,created_at) VALUES ($1,$2,$3,$4,$5,$6)", userId, String(name).trim(), String(email).trim().toLowerCase(), role, hashPassword(password), now());
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({
        error: "An account with that email already exists."
      });
      throw error;
    }
    if (role === "team_lead") {
      if (teamId && (await get("SELECT 1 FROM teams WHERE id=$1", teamId))) {
        await run("INSERT INTO team_leads (team_id,user_id) VALUES ($1,$2)", teamId, userId);
      }
    } else {
      const leadId = reportingLeadId || (await get("SELECT user_id FROM team_leads WHERE team_id=$1 ORDER BY user_id LIMIT 1", teamId)).user_id;
      await run("INSERT INTO team_members (team_id,user_id,reporting_lead_id) VALUES ($1,$2,$3)", teamId, userId, leadId);
    }
    res.status(201).json({
      id: userId,
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      role
    });
  });
  app.post("/api/teams/:teamId/leads", requireRole("admin"), async (req, res) => {
    const {
      leadId
    } = req.body || {};
    if (!(await get("SELECT 1 FROM teams WHERE id=$1", req.params.teamId)) || !(await get("SELECT 1 FROM users WHERE id=$1 AND role='team_lead'", leadId))) {
      return res.status(400).json({
        error: "Choose an existing team and Team Lead."
      });
    }
    await run("INSERT INTO team_leads (team_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", req.params.teamId, leadId);
    res.json({
      ok: true
    });
  });
  app.get("/api/projects", async (req, res) => {
    const teamIds = await getManagedTeamIds(req.user);
    if (!teamIds.length) return res.json([]);
    const projects = await all(`SELECT p.*,teams.name AS team_name,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) AS task_count,
      (SELECT COUNT(*) FROM task_assignees a JOIN tasks t ON t.id=a.task_id
        WHERE t.project_id=p.id AND a.status='Completed') AS completed_count
      FROM projects p JOIN teams ON teams.id=p.team_id
      WHERE p.team_id IN (${teamIds.map(() => "$1").join(",")}) ORDER BY p.created_at DESC`, ...teamIds);
    res.json(projects.map(project => ({
      ...project,
      progress: project.task_count ? Math.round(project.completed_count * 100 / project.task_count) : 0
    })));
  });
  app.post("/api/projects", requireRole("admin", "team_lead"), async (req, res) => {
    const {
      name,
      teamId,
      description = ""
    } = req.body || {};
    if (!String(name || "").trim()) return res.status(400).json({
      error: "Project name is required."
    });
    if (!(await canManageTeam(req.user, teamId))) return res.status(403).json({
      error: "You cannot create projects in this team."
    });
    const projectId = id();
    await run(`INSERT INTO projects (id,team_id,name,description,created_by,created_at) VALUES ($1,$2,$3,$4,$5,$6)`, projectId, teamId, String(name).trim(), String(description).trim(), req.user.id, now());
    res.status(201).json(await get("SELECT * FROM projects WHERE id=$1", projectId));
  });
  app.post("/api/brief-plans/generate", requireRole("admin", "team_lead"), async (req, res) => {
    if (hostedDemo) return res.status(503).json({ error: "Create from brief is available only in local development because it requires your local Ollama server." });
    const teamId = typeof req.body?.teamId === "string" ? req.body.teamId : "";
    const rawProjectId = req.body?.projectId;
    if (rawProjectId !== undefined && rawProjectId !== null && typeof rawProjectId !== "string") {
      return res.status(400).json({ error: "Choose a project in the selected team." });
    }
    const projectId = rawProjectId || null;
    const brief = typeof req.body?.brief === "string" ? req.body.brief.trim() : "";
    if (!teamId) return res.status(400).json({ error: "Choose a team." });
    if (!brief) return res.status(400).json({ error: "Paste a client brief to generate a plan." });
    if (brief.length < 20) return res.status(400).json({ error: "The brief must contain at least 20 characters." });
    if (brief.length > MAX_BRIEF_LENGTH) return res.status(400).json({ error: `The brief cannot exceed ${MAX_BRIEF_LENGTH} characters.` });
    if (!(await canManageTeam(req.user, teamId))) return res.status(403).json({ error: "You cannot create tasks in this team." });
    if (projectId && typeof projectId !== "string") return res.status(400).json({ error: "Choose a project in the selected team." });
    if (projectId && !(await get("SELECT 1 FROM projects WHERE id=$1 AND team_id=$2", projectId, teamId))) {
      return res.status(400).json({ error: "Choose a project in the selected team." });
    }

    const controller = new AbortController();
    const abortWhenClientLeaves = () => controller.abort();
    req.once("aborted", abortWhenClientLeaves);
    res.once("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      const plan = await planBrief(brief, { signal: controller.signal });
      if (!res.destroyed) res.json(plan);
    } catch (error) {
      if (req.aborted || res.destroyed) return;
      if (error instanceof BriefPlannerError) return res.status(error.status).json({ error: error.message });
      throw error;
    } finally {
      req.off("aborted", abortWhenClientLeaves);
    }
  });
  app.delete("/api/projects/:projectId", requireRole("admin", "team_lead"), async (req, res) => {
    const result = await db.transaction(async () => {
      const project = await get("SELECT id,team_id FROM projects WHERE id=$1 FOR UPDATE", req.params.projectId);
      if (!project) return { status: 404, error: "Project not found." };
      if (!(await canManageTeam(req.user, project.team_id))) {
        return { status: 403, error: "You cannot delete projects in this team." };
      }
      if (await get("SELECT 1 FROM tasks WHERE project_id=$1 LIMIT 1", project.id)) {
        return { status: 409, error: "Projects with tasks cannot be deleted. Move or remove the tasks first." };
      }
      await run("DELETE FROM projects WHERE id=$1", project.id);
      return { status: 204 };
    });
    if (result.status !== 204) return res.status(result.status).json({ error: result.error });
    res.status(204).end();
  });
  app.get("/api/tasks", async (req, res) => {
    const teamIds = await getManagedTeamIds(req.user);
    const filters = [];
    const params = [];
    if (!teamIds.length) return res.json([]);
    filters.push(`t.team_id IN (${teamIds.map(() => "$1").join(",")})`);
    params.push(...teamIds);
    if (req.user.role === "employee") {
      filters.push("EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id=t.id AND ta.employee_id=$1)");
      params.push(req.user.id);
    }
    if (req.query.employeeId && req.user.role !== "employee") {
      filters.push("EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id=t.id AND ta.employee_id=$1)");
      params.push(String(req.query.employeeId));
    }
    if (req.query.projectId) {
      filters.push("t.project_id=$1");
      params.push(String(req.query.projectId));
    }
    if (req.query.priority) {
      filters.push("t.priority=$1");
      params.push(String(req.query.priority));
    }
    if (req.query.deadline === "today") {
      filters.push("t.deadline=$1");
      params.push(now().slice(0, 10));
    }
    if (req.query.deadline === "overdue") {
      filters.push("t.deadline < $1");
      params.push(now().slice(0, 10));
    }
    const rows = await all(`SELECT t.id FROM tasks t WHERE ${filters.join(" AND ")} ORDER BY
      CASE t.priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END,
      t.deadline IS NULL,t.deadline,t.created_at DESC`, ...params);
    const viewerId = req.user.role === "employee" ? req.user.id : req.query.employeeId ? String(req.query.employeeId) : null;
    const tasks = await Promise.all(rows.map(async ({
      id: taskId
    }) => {
      const task = await taskRow(taskId, viewerId, req.user.role === "employee" ? req.user.id : null);
      if (viewerId && req.user.role !== "employee") task.status = task.viewer_status;
      return task;
    }));
    const filteredTasks = tasks.filter(task => !req.query.status || task.viewer_status === req.query.status || task.status === req.query.status);
    res.json(filteredTasks);
  });
  app.post("/api/tasks", requireRole("admin", "team_lead"), async (req, res) => {
    const {
      title,
      teamId,
      projectId = null,
      description = "",
      deliverables = "",
      assigneeIds,
      priority = "Medium",
      startDate = null,
      deadline = null,
      estimatedHours = 0,
      parentTaskId = null
    } = req.body || {};
    if (!String(title || "").trim()) return res.status(400).json({
      error: "Task title is required."
    });
    if (!(await canManageTeam(req.user, teamId))) return res.status(403).json({
      error: "You cannot create tasks in this team."
    });
    if (!priorities.includes(priority)) return res.status(400).json({
      error: "Choose a valid priority."
    });
    const assignmentError = await validateAssignmentScope(teamId, assigneeIds);
    if (assignmentError) return res.status(400).json({
      error: assignmentError
    });
    if (projectId && !(await get("SELECT 1 FROM projects WHERE id=$1 AND team_id=$2", projectId, teamId))) {
      return res.status(400).json({
        error: "The project must belong to the selected team."
      });
    }
    if (parentTaskId && !(await get("SELECT 1 FROM tasks WHERE id=$1 AND team_id=$2 AND parent_task_id IS NULL", parentTaskId, teamId))) {
      return res.status(400).json({
        error: "The parent task must belong to the selected team."
      });
    }
    if (deadline && startDate && deadline < startDate) return res.status(400).json({
      error: "Deadline cannot be before the start date."
    });
    if (!validDate(startDate) || !validDate(deadline)) return res.status(400).json({
      error: "Start date and deadline must be valid calendar dates."
    });
    const hours = Number(estimatedHours);
    if (!Number.isFinite(hours) || hours < 0 || hours > 10000) return res.status(400).json({
      error: "Estimated hours must be between 0 and 10,000."
    });
    const timestamp = now();
    let taskId;
    await db.transaction(async () => {
      taskId = await insertTaskRecord({
        teamId,
        projectId,
        title: String(title).trim(),
        description: String(description).trim(),
        deliverables: String(deliverables).trim(),
        priority,
        startDate,
        deadline,
        estimatedHours: hours,
        assigneeIds,
        parentTaskId,
        createdBy: req.user.id,
        timestamp,
      });
      for (const employeeId of assigneeIds) await notify(employeeId, taskId, "assignment", `You were assigned “${String(title).trim()}”.`);
    });
    res.status(201).json(await taskRow(taskId));
  });
  app.post("/api/tasks/brief-batch", requireRole("admin", "team_lead"), async (req, res) => {
    if (hostedDemo) return res.status(503).json({ error: "Create from brief is disabled in the hosted demo." });
    const { teamId, idempotencyKey } = req.body || {};
    const projectId = req.body?.projectId ?? null;
    if (typeof teamId !== "string" || !teamId) return res.status(400).json({ error: "Choose a team." });
    if (typeof idempotencyKey !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      return res.status(400).json({ error: "A valid request key is required. Try submitting again." });
    }
    if (!(await canManageTeam(req.user, teamId))) return res.status(403).json({ error: "You cannot create tasks in this team." });
    if (projectId !== null && (typeof projectId !== "string"
      || !(await get("SELECT 1 FROM projects WHERE id=$1 AND team_id=$2", projectId, teamId)))) {
      return res.status(400).json({ error: "Choose a project in the selected team." });
    }

    let drafts;
    try {
      drafts = normalizeTaskDrafts(req.body?.tasks);
    } catch (error) {
      if (error instanceof DraftValidationError) return res.status(400).json({ error: error.message });
      throw error;
    }
    for (const draft of drafts) {
      const assignmentError = await validateAssignmentScope(teamId, draft.assigneeIds);
      if (assignmentError) return res.status(400).json({ error: assignmentError });
    }

    const requestHash = createHash("sha256")
      .update(JSON.stringify({ teamId, projectId, tasks: drafts }))
      .digest("hex");
    const timestamp = now();
    let result;
    try {
      result = await db.transaction(async () => {
          const team = await get("SELECT id FROM teams WHERE id=$1 FOR KEY SHARE", teamId);
          if (!team) return { status: 403, error: "You cannot create tasks in this team." };
          if (req.user.role === "team_lead"
            && !(await get("SELECT team_id FROM team_leads WHERE team_id=$1 AND user_id=$2 FOR KEY SHARE", teamId, req.user.id))) {
            return { status: 403, error: "You cannot create tasks in this team." };
        }
          if (projectId && !(await get("SELECT id FROM projects WHERE id=$1 AND team_id=$2 FOR KEY SHARE", projectId, teamId))) {
            return { status: 400, error: "Choose a project in the selected team." };
          }
          for (const draft of drafts) {
            const members = await all(`SELECT user_id FROM team_members
              WHERE team_id=$1 AND user_id=ANY($2) FOR KEY SHARE`, teamId, draft.assigneeIds);
            if (members.length !== draft.assigneeIds.length) {
              return { status: 400, error: "Every assignee must belong to the selected team." };
            }
          }

          const inserted = await get(`INSERT INTO brief_plan_batches
            (idempotency_key,created_by,request_hash,result_json,created_at)
            VALUES ($1,$2,$3,'{}'::JSONB,$4)
            ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key`,
          idempotencyKey, req.user.id, requestHash, timestamp);
          if (!inserted) {
            const existing = await get(`SELECT created_by,request_hash,result_json
              FROM brief_plan_batches WHERE idempotency_key=$1 FOR UPDATE`, idempotencyKey);
            if (!existing || existing.created_by !== req.user.id || existing.request_hash !== requestHash
              || !Array.isArray(existing.result_json?.taskIds)) {
              return { status: 409, error: "This request key was already used for a different task plan. Generate a new plan before retrying." };
            }
            return { status: 200, payload: existing.result_json };
          }

          const createdIds = [];
          for (const draft of drafts) {
            const parentTaskId = await insertTaskRecord({
              teamId,
              projectId,
              title: draft.title,
              description: draft.description,
              deliverables: draft.deliverables,
              priority: draft.priority,
              deadline: draft.deadline,
              assigneeIds: draft.assigneeIds,
              createdBy: req.user.id,
              timestamp,
            });
            createdIds.push(parentTaskId);
            for (const subtask of draft.subtasks) {
              const subtaskId = await insertTaskRecord({
                teamId,
                projectId,
                title: subtask.title,
                description: subtask.description,
                deliverables: "",
                priority: draft.priority,
                deadline: null,
                assigneeIds: draft.assigneeIds,
                parentTaskId,
                createdBy: req.user.id,
                timestamp,
              });
              createdIds.push(subtaskId);
            }
          }
          const payload = { taskIds: createdIds, createdCount: createdIds.length };
          await run("UPDATE brief_plan_batches SET result_json=$1::JSONB WHERE idempotency_key=$2", JSON.stringify(payload), idempotencyKey);
          return { status: 201, payload };
        });
    } catch (error) {
      if (typeof error?.code === "string") {
        return res.status(503).json({ error: "Task plan save could not be confirmed. Retry this same request key; a committed batch will not be duplicated. Your draft is still available." });
      }
      throw error;
    }
    if (result.error) return res.status(result.status).json({ error: result.error });

    try {
      await sendBriefBatchNotifications(idempotencyKey, req.user.id);
    } catch (error) {
      if (error instanceof BriefBatchNotificationError) {
        return res.status(503).json({ error: "Tasks were saved, but assignment notifications could not be saved. Retry this same request; it is safe to retry." });
      }
      throw error;
    }
    res.status(result.status).json(result.payload);
  });
  app.patch("/api/tasks/:taskId", async (req, res) => {
    const task = await get("SELECT * FROM tasks WHERE id=$1", req.params.taskId);
    if (!task) return res.status(404).json({
      error: "Task not found."
    });
    if (!(await canManageTeam(req.user, task.team_id))) return res.status(403).json({
      error: "Only the authorized Team Lead or Administrator can edit task details."
    });
    const fields = {
      title: req.body?.title,
      description: req.body?.description,
      deliverables: req.body?.deliverables,
      priority: req.body?.priority,
      start_date: req.body?.startDate,
      deadline: req.body?.deadline,
      estimated_hours: req.body?.estimatedHours,
      project_id: req.body?.projectId,
      parent_task_id: req.body?.parentTaskId
    };
    const updates = Object.entries(fields).filter(([, value]) => value !== undefined);
    if (updates.some(([key, value]) => key === "priority" && !priorities.includes(value))) return res.status(400).json({
      error: "Choose a valid priority."
    });
    if (updates.some(([key, value]) => ["title", "description", "deliverables"].includes(key) && typeof value !== "string")) {
      return res.status(400).json({
        error: "Task text fields must be strings."
      });
    }
    const updatedStart = req.body?.startDate === undefined ? task.start_date : req.body.startDate;
    const updatedDeadline = req.body?.deadline === undefined ? task.deadline : req.body.deadline;
    if (!validDate(updatedStart) || !validDate(updatedDeadline)) {
      return res.status(400).json({
        error: "Start date and deadline must be valid calendar dates."
      });
    }
    if (updatedDeadline && updatedStart && updatedDeadline < updatedStart) {
      return res.status(400).json({
        error: "Deadline cannot be before the start date."
      });
    }
    if (req.body?.title !== undefined && !String(req.body.title).trim()) return res.status(400).json({
      error: "Task title cannot be empty."
    });
    if (req.body?.estimatedHours !== undefined) {
      const hours = Number(req.body.estimatedHours);
      if (!Number.isFinite(hours) || hours < 0 || hours > 10000) return res.status(400).json({
        error: "Estimated hours must be between 0 and 10,000."
      });
    }
    if (req.body?.projectId && !(await get("SELECT 1 FROM projects WHERE id=$1 AND team_id=$2", req.body.projectId, task.team_id))) {
      return res.status(400).json({
        error: "The project must belong to the task's team."
      });
    }
    if (req.body?.parentTaskId && (req.body.parentTaskId === task.id || !(await get("SELECT 1 FROM tasks WHERE id=$1 AND team_id=$2 AND parent_task_id IS NULL", req.body.parentTaskId, task.team_id)))) {
      return res.status(400).json({
        error: "Choose a different parent task from the same team."
      });
    }
    const validColumns = updates.filter(([key]) => Object.hasOwn({
      title: 1,
      description: 1,
      deliverables: 1,
      priority: 1,
      start_date: 1,
      deadline: 1,
      estimated_hours: 1,
      project_id: 1,
      parent_task_id: 1
    }, key));
    if (validColumns.length) {
      const assignments = validColumns.map(([column]) => `${column}=$1`).join(",");
      const values = validColumns.map(([, value]) => value);
      await run(`UPDATE tasks SET ${assignments},updated_at=$1 WHERE id=$2`, ...values, now(), task.id);
    }
    res.json(await taskRow(task.id));
  });
  app.put("/api/tasks/:taskId/assignees", async (req, res) => {
    const task = await get("SELECT * FROM tasks WHERE id=$1", req.params.taskId);
    if (!task) return res.status(404).json({
      error: "Task not found."
    });
    if (!(await canManageTeam(req.user, task.team_id))) return res.status(403).json({
      error: "You cannot reassign work outside your authorized teams."
    });
    const assigneeIds = req.body?.assigneeIds;
    const assignmentError = await validateAssignmentScope(task.team_id, assigneeIds);
    if (assignmentError) return res.status(400).json({
      error: assignmentError
    });
    const oldAssignees = (await all("SELECT employee_id FROM task_assignees WHERE task_id=$1", task.id)).map(row => row.employee_id);
    const timestamp = now();
    await db.transaction(async () => {
      for (const employeeId of oldAssignees) {
        if (!assigneeIds.includes(employeeId)) {
          const blocker = await get(`SELECT * FROM task_blockers
            WHERE task_id=$1 AND employee_id=$2 AND resolved_at IS NULL FOR UPDATE`, task.id, employeeId);
          if (blocker) await resolveOpenBlocker(blocker, req.user.id, "Assignment removed.", timestamp);
          await notify(employeeId, task.id, "reassignment", `You were removed from “${task.title}”.`);
          await run("DELETE FROM task_assignees WHERE task_id=$1 AND employee_id=$2", task.id, employeeId);
        }
      }
      for (const employeeId of assigneeIds) {
        if (!oldAssignees.includes(employeeId)) {
          await run("INSERT INTO task_assignees (task_id,employee_id,assigned_at,last_activity_at) VALUES ($1,$2,$3,$4)", task.id, employeeId, timestamp, timestamp);
          await recordTransition(task.id, employeeId, req.user.id, "", "To Do", "Task assigned");
          await notify(employeeId, task.id, oldAssignees.length ? "reassignment" : "assignment", oldAssignees.length ? `“${task.title}” was reassigned to you.` : `You were assigned “${task.title}”.`);
        }
      }
    });
    await run("UPDATE tasks SET updated_at=$1 WHERE id=$2", now(), task.id);
    res.json(await taskRow(task.id));
  });
  app.post("/api/tasks/:taskId/blockers", async (req, res) => {
    if (req.user.role !== "employee") return res.status(403).json({
      error: "Only employees can raise blockers."
    });
    const task = await get("SELECT id,title,team_id FROM tasks WHERE id=$1", req.params.taskId);
    if (!task || !(await canAccessTask(req.user, task.id))) return res.status(404).json({
      error: "Task not found."
    });
    const reason = req.body?.reason;
    const rawNote = req.body?.note ?? "";
    if (!blockerReasons.includes(reason)) return res.status(400).json({
      error: "Choose a valid blocker reason."
    });
    if (typeof rawNote !== "string" || rawNote.trim().length > 2000) return res.status(400).json({
      error: "Blocker notes must be 2,000 characters or fewer."
    });
    const note = rawNote.trim();
    if (reason === "Other" && !note) return res.status(400).json({
      error: "Add a note when choosing Other."
    });
    const blocker = await db.transaction(async () => {
      const assignment = await get(`SELECT status FROM task_assignees
        WHERE task_id=$1 AND employee_id=$2 FOR UPDATE`, task.id, req.user.id);
      if (!assignment) return { statusCode: 404, error: "Task not found." };
      if (assignment.status === "Completed") return { statusCode: 409, error: "Blockers cannot be raised on completed assignments." };
      const timestamp = now();
      const created = await get(`INSERT INTO task_blockers
        (id,task_id,employee_id,reason,note,raised_at)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (task_id,employee_id) WHERE resolved_at IS NULL DO NOTHING
        RETURNING *`, id(), task.id, req.user.id, reason, note, timestamp);
      if (!created) return { conflict: true };
      await recordBlockerEvent(created, "raised", req.user.id, note, timestamp);
      await touchAssignment(task.id, req.user.id, timestamp);
      await notifyTeamLead(task.team_id, task.id, "blocker", `${req.user.name} reported a blocker on “${task.title}”.`);
      return { blocker: created };
    });
    if (blocker.error) return res.status(blocker.statusCode).json({ error: blocker.error });
    if (blocker.conflict) return res.status(409).json({
      error: "This assignment already has an open blocker."
    });
    res.status(201).json(blocker.blocker);
  });
  app.patch("/api/blockers/:blockerId/resolve", async (req, res) => {
    const rawNote = req.body?.note ?? "";
    if (typeof rawNote !== "string" || rawNote.trim().length > 2000) return res.status(400).json({
      error: "Resolution notes must be 2,000 characters or fewer."
    });
    const blocker = await get(`SELECT b.*,t.team_id
      FROM task_blockers b JOIN tasks t ON t.id=b.task_id
      WHERE b.id=$1 AND b.resolved_at IS NULL`, req.params.blockerId);
    if (!blocker) return res.status(404).json({
      error: "Open blocker not found."
    });
    if (req.user.role === "employee") {
      if (blocker.employee_id !== req.user.id
        || !(await get("SELECT 1 FROM task_assignees WHERE task_id=$1 AND employee_id=$2", blocker.task_id, req.user.id))) {
        return res.status(404).json({ error: "Open blocker not found." });
      }
    } else if (!await canManageTeam(req.user, blocker.team_id)) {
      return res.status(404).json({ error: "Open blocker not found." });
    }
    const resolved = await db.transaction(async () => {
      const locked = await get("SELECT * FROM task_blockers WHERE id=$1 AND resolved_at IS NULL FOR UPDATE", blocker.id);
      return locked ? resolveOpenBlocker(locked, req.user.id, rawNote.trim()) : null;
    });
    if (!resolved) return res.status(409).json({
      error: "This blocker has already been resolved."
    });
    res.json(resolved);
  });
  app.get("/api/tasks/:taskId", async (req, res) => {
    if (!(await canAccessTask(req.user, req.params.taskId))) return res.status(404).json({
      error: "Task not found."
    });
    const task = await taskRow(req.params.taskId, req.user.role === "employee" ? req.user.id : null);
    const employeeBlockerFilter = req.user.role === "employee" ? " AND b.employee_id=$2" : "";
    const eventEmployeeFilter = req.user.role === "employee" ? " AND event.employee_id=$2" : "";
    const detailParams = req.user.role === "employee" ? [task.id, req.user.id] : [task.id];
    res.json({
      ...task,
      comments: await all(`SELECT c.*,u.name AS author_name,u.role AS author_role FROM comments c
        JOIN users u ON u.id=c.author_id WHERE c.task_id=$1 ORDER BY c.created_at`, task.id),
      reviews: await all(`SELECT r.*,u.name AS reviewer_name,e.name AS employee_name FROM reviews r
        JOIN users u ON u.id=r.reviewer_id JOIN users e ON e.id=r.employee_id
        WHERE r.task_id=$1 ORDER BY r.created_at DESC`, task.id),
      history: await all(`SELECT h.*,u.name AS actor_name,e.name AS employee_name FROM status_history h
        JOIN users u ON u.id=h.actor_id JOIN users e ON e.id=h.employee_id
        WHERE h.task_id=$1 ORDER BY h.created_at`, task.id),
      attachments: await all(`SELECT a.id,a.task_id,a.uploaded_by,a.filename,a.mime_type,a.size,a.created_at,u.name AS uploader_name
        FROM attachments a JOIN users u ON u.id=a.uploaded_by WHERE a.task_id=$1 ORDER BY a.created_at DESC`, task.id),
      subtasks: await all("SELECT id,title,priority,deadline FROM tasks WHERE parent_task_id=$1 ORDER BY created_at", task.id),
      blockers: await all(`SELECT b.*,employee.name AS employee_name,resolver.name AS resolver_name
        FROM task_blockers b
        JOIN users employee ON employee.id=b.employee_id
        LEFT JOIN users resolver ON resolver.id=b.resolved_by
        WHERE b.task_id=$1${employeeBlockerFilter}
        ORDER BY b.raised_at DESC`, ...detailParams),
      blockerEvents: await all(`SELECT event.*,actor.name AS actor_name,employee.name AS employee_name
        FROM task_blocker_events event
        JOIN users actor ON actor.id=event.actor_id
        JOIN users employee ON employee.id=event.employee_id
        WHERE event.task_id=$1${eventEmployeeFilter}
        ORDER BY event.created_at`, ...detailParams)
    });
  });
  app.post("/api/tasks/:taskId/progress", async (req, res) => {
    if (req.user.role !== "employee") return res.status(403).json({
      error: "Only assigned employees can submit progress updates."
    });
    if (!(await canAccessTask(req.user, req.params.taskId))) return res.status(404).json({
      error: "Task not found."
    });
    const {
      progress,
      comment = ""
    } = req.body || {};
    const value = Number(progress);
    if (!Number.isInteger(value) || value < 0 || value > 99) return res.status(400).json({
      error: "Progress must be a whole number from 0 to 99 until the Team Lead approves completion."
    });
    const current = await get("SELECT status FROM task_assignees WHERE task_id=$1 AND employee_id=$2", req.params.taskId, req.user.id);
    if (["In Review", "Approved", "Completed"].includes(current.status)) return res.status(409).json({
      error: "This submission is under review. Wait for Team Lead feedback before changing progress."
    });
    if (current.status === "To Do" || current.status === "Changes Requested") {
      if (!(await transitionAllowed(current.status, "In Progress", "employee"))) {
        return res.status(409).json({
          error: "The current workflow does not allow this status change."
        });
      }
      await recordTransition(req.params.taskId, req.user.id, req.user.id, current.status, "In Progress", "Progress update");
    } else if (!(await transitionAllowed(current.status, current.status, "employee"))) {
      return res.status(409).json({
        error: "The current workflow does not allow progress updates in this status."
      });
    }
    await run("UPDATE task_assignees SET progress=$1 WHERE task_id=$2 AND employee_id=$3", value, req.params.taskId, req.user.id);
    const activityTime = now();
    await touchAssignment(req.params.taskId, req.user.id, activityTime);
    await run("UPDATE tasks SET updated_at=$1 WHERE id=$2", activityTime, req.params.taskId);
    const message = String(comment).trim();
    if (message) {
      await run("INSERT INTO comments (id,task_id,author_id,body,kind,created_at) VALUES ($1,$2,$3,$4,$5,$6)", id(), req.params.taskId, req.user.id, message, "progress", now());
    }
    const task = await get("SELECT title,team_id FROM tasks WHERE id=$1", req.params.taskId);
    await notifyTeamLead(task.team_id, req.params.taskId, "progress", `${req.user.name} updated progress on “${task.title}”.`);
    res.json(await taskRow(req.params.taskId, req.user.id));
  });
  app.post("/api/tasks/:taskId/submit", async (req, res) => {
    if (req.user.role !== "employee") return res.status(403).json({
      error: "Only assigned employees can submit work for review."
    });
    if (!(await canAccessTask(req.user, req.params.taskId))) return res.status(404).json({
      error: "Task not found."
    });
    const current = await get("SELECT status FROM task_assignees WHERE task_id=$1 AND employee_id=$2", req.params.taskId, req.user.id);
    if (!["In Progress", "Changes Requested"].includes(current.status)) {
      return res.status(409).json({
        error: "Only in-progress work or requested changes can be submitted for review."
      });
    }
    if (!(await transitionAllowed(current.status, "In Review", "employee"))) {
      return res.status(409).json({
        error: "The current workflow does not allow this submission transition."
      });
    }
    const comment = String(req.body?.comment || "").trim();
    await db.transaction(async () => {
      await recordTransition(req.params.taskId, req.user.id, req.user.id, current.status, "In Review", comment || "Submitted for review");
      if (comment) await run("INSERT INTO comments (id,task_id,author_id,body,kind,created_at) VALUES ($1,$2,$3,$4,$5,$6)", id(), req.params.taskId, req.user.id, comment, "submission", now());
      const task = await get("SELECT title,team_id FROM tasks WHERE id=$1", req.params.taskId);
      await notifyTeamLead(task.team_id, req.params.taskId, "review", `${req.user.name} submitted “${task.title}” for review.`);
    });
    res.json(await taskRow(req.params.taskId, req.user.id));
  });
  app.post("/api/tasks/:taskId/reviews", async (req, res) => {
    const task = await get("SELECT * FROM tasks WHERE id=$1", req.params.taskId);
    if (!task) return res.status(404).json({
      error: "Task not found."
    });
    if (!(await canManageTeam(req.user, task.team_id))) return res.status(403).json({
      error: "Only the responsible Team Lead or an Administrator can review this task."
    });
    const employeeId = getAssignedEmployee(req.user, task.id, req.body?.employeeId);
    if (!employeeId) return res.status(400).json({
      error: "Choose an assigned employee's submission to review."
    });
    const assignment = await get("SELECT status FROM task_assignees WHERE task_id=$1 AND employee_id=$2", task.id, employeeId);
    if (!assignment) return res.status(400).json({
      error: "That employee is not assigned to this task."
    });
    if (assignment.status !== "In Review") return res.status(409).json({
      error: "Only work submitted for review can be reviewed."
    });
    const decision = req.body?.decision;
    if (!["Approved", "Changes Requested"].includes(decision)) return res.status(400).json({
      error: "Choose Approved or Changes Requested."
    });
    if (!(await transitionAllowed("In Review", decision, "team_lead")) || decision === "Approved" && !(await transitionAllowed("Approved", "Completed", "team_lead"))) {
      return res.status(409).json({
        error: "The current workflow does not allow this review decision."
      });
    }
    const feedback = String(req.body?.feedback || "").trim();
    if (decision === "Changes Requested" && !feedback) return res.status(400).json({
      error: "Explain what needs to change."
    });
    await db.transaction(async () => {
      await run(`INSERT INTO reviews (id,task_id,employee_id,reviewer_id,decision,feedback,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, id(), task.id, employeeId, req.user.id, decision, feedback, now());
      await recordTransition(task.id, employeeId, req.user.id, "In Review", decision, feedback);
      await run("INSERT INTO comments (id,task_id,author_id,body,kind,created_at) VALUES ($1,$2,$3,$4,$5,$6)", id(), task.id, req.user.id, feedback || "Approved.", "review", now());
      if (decision === "Approved") {
        await recordTransition(task.id, employeeId, req.user.id, "Approved", "Completed", "Approved by Team Lead");
        const blocker = await get(`SELECT * FROM task_blockers
          WHERE task_id=$1 AND employee_id=$2 AND resolved_at IS NULL FOR UPDATE`, task.id, employeeId);
        if (blocker) await resolveOpenBlocker(blocker, req.user.id, "Automatically resolved when the assignment was completed.");
      }
      await notify(employeeId, task.id, decision === "Approved" ? "approved" : "changes_requested", decision === "Approved" ? `Your work on “${task.title}” was approved.` : `Changes were requested on “${task.title}”.`);
    });
    res.json(await taskRow(task.id));
  });
  app.post("/api/tasks/:taskId/comments", async (req, res) => {
    if (!(await canAccessTask(req.user, req.params.taskId))) return res.status(404).json({
      error: "Task not found."
    });
    const body = String(req.body?.body || "").trim();
    if (!body) return res.status(400).json({
      error: "Comment cannot be empty."
    });
    const commentId = id();
    await run("INSERT INTO comments (id,task_id,author_id,body,kind,created_at) VALUES ($1,$2,$3,$4,$5,$6)", commentId, req.params.taskId, req.user.id, body, "comment", now());
    if (req.user.role === "employee") await touchAssignment(req.params.taskId, req.user.id);
    const task = await get("SELECT title,team_id FROM tasks WHERE id=$1", req.params.taskId);
    if (req.user.role === "employee") await notifyTeamLead(task.team_id, req.params.taskId, "comment", `${req.user.name} commented on “${task.title}”.`);else {
      const assignees = await all("SELECT employee_id FROM task_assignees WHERE task_id=$1", req.params.taskId);
      for (const {
        employee_id: employeeId
      } of assignees) await notify(employeeId, req.params.taskId, "feedback", `New feedback on “${task.title}”.`);
    }
    res.status(201).json(await get(`SELECT c.*,u.name AS author_name,u.role AS author_role FROM comments c
      JOIN users u ON u.id=c.author_id WHERE c.id=$1`, commentId));
  });
  app.post("/api/tasks/:taskId/attachments", (req, res, next) => {
    if (hostedDemo) return res.status(503).json({ error: "Attachments are disabled in the hosted demo because file storage is not persistent." });
    upload.array("files", 5)(req, res, next);
  }, async (req, res) => {
    if (!(await canAccessTask(req.user, req.params.taskId))) {
      for (const file of req.files || []) unlinkSync(file.path);
      return res.status(404).json({
        error: "Task not found."
      });
    }
    if (!req.files?.length) return res.status(400).json({
      error: "Select at least one file to upload."
    });
    const files = await Promise.all(req.files.map(async file => {
      const attachmentId = id();
      await run(`INSERT INTO attachments
        (id,task_id,uploaded_by,filename,stored_name,mime_type,size,created_at) VALUES ($1,$1,$1,$1,$1,$1,$1,$1)`, attachmentId, req.params.taskId, req.user.id, basename(file.originalname), file.filename, file.mimetype, file.size, now());
      return {
        id: attachmentId,
        filename: basename(file.originalname),
        size: file.size
      };
    }));
    if (req.user.role === "employee") await touchAssignment(req.params.taskId, req.user.id);
    res.status(201).json(files);
  });
  app.get("/api/attachments/:attachmentId", async (req, res) => {
    const attachment = await get("SELECT * FROM attachments WHERE id=$1", req.params.attachmentId);
    if (!attachment || !(await canAccessTask(req.user, attachment.task_id))) return res.status(404).json({
      error: "Attachment not found."
    });
    const filePath = resolve(uploadDirectory, attachment.stored_name);
    if (!filePath.startsWith(`${uploadDirectory}\\`) && !filePath.startsWith(`${uploadDirectory}/`)) {
      return res.status(400).json({
        error: "Invalid attachment path."
      });
    }
    if (!existsSync(filePath)) return res.status(404).json({
      error: "Attachment file is missing."
    });
    res.download(filePath, attachment.filename);
  });
  app.get("/api/tasks/:taskId/history", async (req, res) => {
    if (!(await canAccessTask(req.user, req.params.taskId))) return res.status(404).json({
      error: "Task not found."
    });
    res.json(await all(`SELECT h.*,u.name AS actor_name,e.name AS employee_name FROM status_history h
      JOIN users u ON u.id=h.actor_id JOIN users e ON e.id=h.employee_id
      WHERE h.task_id=$1 ORDER BY h.created_at`, req.params.taskId));
  });
  app.get("/api/time-entries", async (req, res) => {
    if (req.user.role === "employee") {
      return res.json(await all(`SELECT te.*,t.title AS task_title,u.name AS employee_name FROM time_entries te
        JOIN tasks t ON t.id=te.task_id JOIN users u ON u.id=te.employee_id
        WHERE te.employee_id=$1 ORDER BY te.started_at DESC`, req.user.id));
    }
    const teamIds = await getManagedTeamIds(req.user);
    if (!teamIds.length) return res.json([]);
    res.json(await all(`SELECT te.*,t.title AS task_title,u.name AS employee_name FROM time_entries te
      JOIN tasks t ON t.id=te.task_id JOIN users u ON u.id=te.employee_id
      WHERE t.team_id IN (${teamIds.map(() => "$1").join(",")}) ORDER BY te.started_at DESC`, ...teamIds));
  });
  app.post("/api/time-entries", async (req, res) => {
    const {
      taskId,
      minutes,
      note = "",
      startedAt = now()
    } = req.body || {};
    if (!Number.isInteger(Number(minutes)) || Number(minutes) < 1 || Number(minutes) > 24 * 60) {
      return res.status(400).json({
        error: "Time entry must be between 1 and 1,440 minutes."
      });
    }
    if (!(await canAccessTask(req.user, taskId))) return res.status(404).json({
      error: "Task not found."
    });
    if (req.user.role !== "employee") return res.status(403).json({
      error: "Time entries must be logged by the assigned employee."
    });
    const entryId = id();
    await run(`INSERT INTO time_entries (id,task_id,employee_id,minutes,note,started_at,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, entryId, taskId, req.user.id, Number(minutes), String(note).trim(), startedAt, now());
    await touchAssignment(taskId, req.user.id);
    const task = await get("SELECT title,team_id FROM tasks WHERE id=$1", taskId);
    await notifyTeamLead(task.team_id, taskId, "time_entry", `${req.user.name} logged time on “${task.title}”.`);
    res.status(201).json(await get("SELECT * FROM time_entries WHERE id=$1", entryId));
  });
  app.get("/api/notifications", async (req, res) => {
    const today = now().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const teamIds = await getManagedTeamIds(req.user);
    if (teamIds.length) {
      const employeeScope = req.user.role === "employee" ? " AND a.employee_id=$1" : "";
      const dueTasks = await all(`SELECT t.id,t.title,t.deadline,t.team_id,a.employee_id,a.status
        FROM tasks t JOIN task_assignees a ON a.task_id=t.id
        WHERE t.team_id IN (${teamIds.map(() => "$1").join(",")})
          AND t.deadline IS NOT NULL AND t.deadline <= $1 AND a.status!='Completed'${employeeScope}`, ...teamIds, tomorrow, ...(req.user.role === "employee" ? [req.user.id] : []));
      for (const task of dueTasks) {
        const kind = task.deadline < today ? "overdue" : "deadline_approaching";
        const recipients = req.user.role === "employee" ? [req.user.id] : [task.employee_id, ...(await all("SELECT user_id FROM team_leads WHERE team_id=$1", task.team_id)).map(row => row.user_id)];
        for (const recipientId of new Set(recipients)) {
          const exists = await get(`SELECT 1 FROM notifications WHERE recipient_id=$1 AND task_id=$2
            AND kind=$3 AND substr(created_at,1,10)=$4`, recipientId, task.id, kind, today);
          if (!exists) await notify(recipientId, task.id, kind, kind === "overdue" ? `“${task.title}” is overdue.` : `“${task.title}” is due ${task.deadline === today ? "today" : "tomorrow"}.`);
        }
      }
    }
    const notifications = await all(`SELECT * FROM notifications WHERE recipient_id=$1
      ORDER BY created_at DESC LIMIT 50`, req.user.id);
    res.json(notifications);
  });
  app.patch("/api/notifications/:notificationId/read", async (req, res) => {
    await run("UPDATE notifications SET read_at=$1 WHERE id=$2 AND recipient_id=$3", now(), req.params.notificationId, req.user.id);
    res.json({
      ok: true
    });
  });
  app.get("/api/dashboard", async (req, res) => {
    const teamIds = await getManagedTeamIds(req.user);
    const filters = ["t.team_id IN (" + teamIds.map(() => "$1").join(",") + ")"];
    const params = [...teamIds];
    if (!teamIds.length) return res.json({
      counts: {},
      workload: [],
      progress: [],
      projectProgress: [],
      focusToday: [],
      openBlockers: [],
      noRecentUpdates: [],
      noRecentUpdatesDays
    });
    if (req.user.role === "employee") {
      filters.push("a.employee_id=$1");
      params.push(req.user.id);
    } else if (req.query.employeeId) {
      filters.push("a.employee_id=$1");
      params.push(String(req.query.employeeId));
    }
    if (req.query.projectId) {
      filters.push("t.project_id=$1");
      params.push(String(req.query.projectId));
    }
    if (req.query.status) {
      filters.push("a.status=$1");
      params.push(String(req.query.status));
    }
    if (req.query.priority) {
      filters.push("t.priority=$1");
      params.push(String(req.query.priority));
    }
    if (req.query.deadline === "today") {
      filters.push("t.deadline=$1");
      params.push(now().slice(0, 10));
    }
    if (req.query.deadline === "overdue") {
      filters.push("t.deadline < $1 AND a.status!='Completed'");
      params.push(now().slice(0, 10));
    }
    const breakdownFilters = [];
    const breakdownParams = [];
    if (req.query.projectId) {
      breakdownFilters.push("t.project_id=$1");
      breakdownParams.push(String(req.query.projectId));
    }
    if (req.query.status) {
      breakdownFilters.push("a.status=$1");
      breakdownParams.push(String(req.query.status));
    }
    if (req.query.priority) {
      breakdownFilters.push("t.priority=$1");
      breakdownParams.push(String(req.query.priority));
    }
    if (req.query.deadline === "today") {
      breakdownFilters.push("t.deadline=$1");
      breakdownParams.push(now().slice(0, 10));
    }
    if (req.query.deadline === "overdue") {
      breakdownFilters.push("t.deadline < $1 AND a.status!='Completed'");
      breakdownParams.push(now().slice(0, 10));
    }
    const breakdownWhere = breakdownFilters.length ? ` AND ${breakdownFilters.join(" AND ")}` : "";
    const selectedEmployee = req.user.role === "employee" ? req.user.id : req.query.employeeId ? String(req.query.employeeId) : null;
    const where = filters.join(" AND ");
    const countRows = await all(`SELECT a.status,COUNT(DISTINCT t.id) AS count FROM tasks t
      JOIN task_assignees a ON a.task_id=t.id WHERE ${where} GROUP BY a.status`, ...params);
    const countsByStatus = Object.fromEntries(countRows.map(row => [row.status, row.count]));
    const totals = await get(`SELECT COUNT(DISTINCT t.id) AS total,
      COUNT(DISTINCT CASE WHEN t.deadline < $1 AND a.status!='Completed' THEN t.id END) AS overdue,
      COUNT(DISTINCT CASE WHEN t.deadline = $2 AND a.status!='Completed' THEN t.id END) AS due_today
      FROM tasks t JOIN task_assignees a ON a.task_id=t.id WHERE ${where}`, now().slice(0, 10), now().slice(0, 10), ...params);
    const workload = req.user.role === "employee" ? [] : await all(`SELECT u.id,u.name,
      COUNT(t.id) AS assigned, SUM(CASE WHEN t.id IS NOT NULL AND a.status='Completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN t.id IS NOT NULL AND a.status='In Progress' THEN 1 ELSE 0 END) AS in_progress,
      SUM(CASE WHEN t.id IS NOT NULL AND a.status='In Review' THEN 1 ELSE 0 END) AS in_review,
      ROUND(AVG(CASE WHEN t.id IS NOT NULL THEN a.progress END)) AS progress
      FROM users u JOIN team_members tm ON tm.user_id=u.id
      LEFT JOIN task_assignees a ON a.employee_id=u.id
      LEFT JOIN tasks t ON t.id=a.task_id AND t.team_id=tm.team_id${breakdownWhere}
      WHERE tm.team_id IN (${teamIds.map(() => "$1").join(",")})${selectedEmployee ? " AND u.id=$1" : ""}
      GROUP BY u.id ORDER BY assigned DESC,u.name`, ...breakdownParams, ...teamIds, ...(selectedEmployee ? [selectedEmployee] : []));
    const progress = req.user.role === "employee" ? [] : await all(`SELECT u.id,u.name,
      COUNT(a.task_id) AS assigned,ROUND(AVG(a.progress)) AS progress
      FROM users u JOIN task_assignees a ON a.employee_id=u.id JOIN tasks t ON t.id=a.task_id
      WHERE t.team_id IN (${teamIds.map(() => "$1").join(",")})${breakdownWhere}${selectedEmployee ? " AND u.id=$1" : ""}
      GROUP BY u.id ORDER BY u.name`, ...teamIds, ...breakdownParams, ...(selectedEmployee ? [selectedEmployee] : []));
    const projectProgress = (await all(`SELECT p.id,p.name,COUNT(DISTINCT t.id) AS total,
      COUNT(DISTINCT CASE WHEN a.status='Completed' THEN t.id END) AS completed
      FROM projects p LEFT JOIN tasks t ON t.project_id=p.id LEFT JOIN task_assignees a ON a.task_id=t.id
      WHERE p.team_id IN (${teamIds.map(() => "$1").join(",")})${breakdownWhere}${selectedEmployee ? " AND a.employee_id=$1" : ""}
      GROUP BY p.id ORDER BY p.name`, ...teamIds, ...breakdownParams, ...(selectedEmployee ? [selectedEmployee] : []))).map(project => ({
      ...project,
      progress: project.total ? Math.round(project.completed * 100 / project.total) : 0
    }));
    const focusToday = req.user.role === "employee" ? await getFocusToday(req.user.id) : [];
    const openBlockers = req.user.role === "employee" ? [] : await getOpenBlockers(teamIds);
    const noRecentUpdates = req.user.role === "employee" ? [] : await getNoRecentUpdates(teamIds);
    res.json({
      counts: {
        total: totals.total,
        in_progress: countsByStatus["In Progress"] || 0,
        in_review: countsByStatus["In Review"] || 0,
        completed: countsByStatus.Completed || 0,
        overdue: totals.overdue,
        due_today: totals.due_today
      },
      workload,
      progress,
      projectProgress,
      focusToday,
      openBlockers,
      noRecentUpdates,
      noRecentUpdatesDays
    });
  });
  app.get("/api/workflow", requireRole("admin"), async (_req, res) => {
    res.json({
      statuses: await all("SELECT code,label,sort_order FROM task_statuses ORDER BY sort_order"),
      transitions: await all("SELECT from_status,to_status,actor_role FROM workflow_rules ORDER BY from_status,to_status")
    });
  });
  app.put("/api/workflow", requireRole("admin"), async (req, res) => {
    const transitions = req.body?.transitions;
    if (!Array.isArray(transitions) || !transitions.length) return res.status(400).json({
      error: "Provide at least one permitted workflow transition."
    });
    const valid = transitions.every(rule => statuses.includes(rule.from_status) && statuses.includes(rule.to_status) && ["employee", "team_lead"].includes(rule.actor_role));
    if (!valid) return res.status(400).json({
      error: "Workflow transitions must use the standard statuses and employee or team_lead roles."
    });
    const required = [["To Do", "In Progress", "employee"], ["Changes Requested", "In Progress", "employee"], ["In Progress", "In Review", "employee"], ["In Review", "Approved", "team_lead"], ["In Review", "Changes Requested", "team_lead"], ["Approved", "Completed", "team_lead"]];
    if (required.some(([from_status, to_status, actor_role]) => !transitions.some(candidate => candidate.from_status === from_status && candidate.to_status === to_status && candidate.actor_role === actor_role))) {
      return res.status(400).json({
        error: "Workflow must preserve employee submission, Team Lead review, and approval before completion."
      });
    }
    await db.transaction(async () => {
      await run("DELETE FROM workflow_rules");
      for (const rule of transitions) await run("INSERT INTO workflow_rules (from_status,to_status,actor_role) VALUES ($1,$1,$1)", rule.from_status, rule.to_status, rule.actor_role);
    });
    res.json({
      transitions: await all("SELECT from_status,to_status,actor_role FROM workflow_rules")
    });
  });
  if (existsSync(frontendDirectory)) {
    app.use(express.static(frontendDirectory));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
      res.sendFile(resolve(frontendDirectory, "index.html"));
    });
  }
  app.use((error, _req, res, _next) => {
    if (error instanceof multer.MulterError) return res.status(400).json({
      error: error.code === "LIMIT_FILE_SIZE" ? "Attachments must be 10 MB or smaller." : "Attachment upload limit exceeded."
    });
    if (error.code === "23503") return res.status(400).json({
      error: "The selected organization, project, or employee could not be found."
    });
    if (process.env.NODE_ENV === "production") {
      console.error("Unhandled server error", error?.name, error?.code);
    } else {
      console.error(error);
    }
    res.status(500).json({
      error: "An unexpected server error occurred."
    });
  });
  return app;
}
