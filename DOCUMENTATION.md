# Orbit — Project Documentation

## What this project is

Orbit is a role-based team task-management workspace. It lets an administrator set up an organisation, Team Leads plan and oversee work, and employees carry out assigned tasks through a controlled review process.

The application uses a React + Vite frontend, an Express API, and PostgreSQL. Every view (table, board, calendar, list, dashboard, and personal tasks) uses the same task data.

## Completed functionality

- Secure sign-in with server-side, HTTP-only session cookies.
- Three roles: Administrator, Team Lead, and Employee.
- Departments, teams, reporting leads, employee accounts, and team membership.
- Projects and tasks, including parent tasks and subtasks.
- Multiple assignees per task, each with independent status and progress.
- Task table, Kanban board, monthly calendar, and list views.
- Task details with instructions, deliverables, assignees, comments, attachments, time entries, review decisions, and activity history.
- Employee progress updates, submission for review, Team Lead approval, and change-request workflow.
- Employee blockers and a manager-facing blocker radar.
- Focus Today ranking for employees, based on status, priority, and deadline.
- Notifications for assignments, reassignments, submissions, and reviews.
- Optional local-Ollama AI assistant that turns a written brief into editable task drafts.
- Configurable workflow transitions while protecting the required review path.
- PostgreSQL migrations, automated integration tests, and a production build command.

## Roles and permissions

| Role | What they can do |
| --- | --- |
| Administrator | Set up departments, teams, Team Leads, and employees; view all workspace data; create/manage projects and tasks; resolve blockers; configure optional workflow transitions. |
| Team Lead | Work only with teams they lead; create projects and tasks; assign/reassign team members; view workload, blockers, and updates; review submissions by approving work or requesting changes. |
| Employee | See only assigned tasks; update own progress; add comments, attachments, and time entries; raise/resolve own blocker; submit work for review. |

## First-time setup

### Requirements

- Node.js **20.19+** or **22.12+**
- A reachable PostgreSQL database
- Optional: Ollama, only for the “Create from brief” feature

### Configure and run

1. Install packages:

   ```powershell
   npm install
   ```

2. Copy `.env.example` to `.env` and set a real PostgreSQL connection string:

   ```dotenv
   DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
   PORT=3000
   ```

3. Create the first administrator. This is only allowed while the `users` table is empty:

   ```powershell
   npm run create-admin
   ```

4. Start the web app and API together:

   ```powershell
   npm run dev
   ```

5. Open the Vite address shown in the terminal, normally `http://127.0.0.1:5173`, and sign in with the administrator account.

On startup, the API automatically applies every numbered SQL migration in `database/migrations` and records it in `schema_migrations`. It does not add real users or sample data in normal use.

### Production-style run

```powershell
npm run build
npm start
```

The API serves the built frontend and listens on `PORT` (default `3000`).

## How to use Orbit

### 1. Administrator: build the organisation

1. Sign in and open **Organization**.
2. Add one or more **Departments**.
3. Create Team Lead accounts, then create a **Team** by choosing its department and Team Lead.
4. Add employee accounts and place each employee in a team with a reporting lead.
5. Create a project from **Projects** or the top navigation, then create tasks for that project.

Departments cannot be deleted while they contain teams. A project cannot be deleted while it still has tasks.

### 2. Team Lead: plan and allocate work

1. Open **Projects** and select **New project**. Choose a team, name the project, and optionally add a description.
2. Open **Tasks** and select **New task**.
3. Choose a team and optional project; enter the title, instructions, deliverables, priority, dates, estimated hours, and one or more assignees.
4. Open a task to reassign people when needed. Only members of that task’s team can be selected.

Team Leads can use task filters and switch between **Table**, **Board**, **Calendar**, and **List** views. The Team page shows workload and active assignments. The dashboard’s **Blocker Radar** surfaces open blockers and assignments with no recent assignee activity.

### 3. Employee: complete an assigned task

1. Open **My Tasks**, or select a task from **My Focus Today** on the Overview page.
2. In the task drawer, read its instructions and deliverables.
3. Use **Your progress** to record progress (up to 99%) and add an update comment if useful.
4. Add discussion comments, upload supporting files, and log time in minutes as needed.
5. When the task is ready, select **Submit for review**.

Employees cannot approve their own work or create/reassign tasks. They only see their own assignments and their own status/progress on multi-assignee tasks.

### 4. Team Lead: review work

1. Open a task that has an assignee in **In Review**.
2. In **Review submission**, enter feedback.
3. Select **Approve work** or **Request changes**.

Requested changes return the employee to the work cycle. Approved work is subsequently marked **Completed** through the Team Lead workflow. A multi-assignee task is complete only when every assignee has been approved.

### 5. Raise and resolve blockers

An employee opens their assigned task and uses **Blocker** to select a reason:

- Unclear brief
- Waiting on someone
- Technical issue
- Other (requires a note)

Only one open blocker is permitted per employee per task. The employee can mark it resolved, while a Team Lead or Administrator can resolve visible blockers from the dashboard with an optional resolution note. Open blockers are excluded from the employee’s Focus Today list.

### 6. Use Focus Today and Mission Orbit

The employee Overview shows up to three personal focus tasks. Ranking considers changes requested, overdue/due-soon dates, and priority, using the Asia/Kolkata calendar day. Completed, in-review, approved, and blocked assignments are excluded.

The Mission Orbit visual on the Overview maps unfinished work by urgency. Select a task planet for a preview, use **View task** to open it, or switch to its accessible list view. The map key explains the visual status, priority, and due-date indicators.

### 7. Create tasks from a brief (optional local AI)

This feature is available to Administrators and Team Leads from **Tasks → Create from brief**.

1. Install and start Ollama yourself. The application does not download models automatically:

   ```powershell
   ollama pull qwen2.5:3b
   ```

2. Add the local AI settings to `.env` (the defaults below are also in `.env.example`):

   ```dotenv
   OLLAMA_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=qwen2.5:3b
   BRIEF_PLAN_TIMEOUT_MS=90000
   ```

3. Choose a team and optional project, enter a brief of at least 20 characters, then select **Generate plan**.
4. Review and edit each draft, deadline, priority, deliverable, clarification, assignee, and subtask before saving.
5. Select the drafts to keep and choose **Create tasks**.

The assistant makes drafts only; nothing is saved until confirmation. It is local-only, supports briefs up to 10,000 characters, generates at most 12 tasks and 8 subtasks per task, and uses loopback-only AI URLs. Manual task creation still works when Ollama is unavailable.

## Task lifecycle

```text
To Do → In Progress → In Review → Approved → Completed
                     ↓
             Changes Requested → In Progress or In Review
```

- Employees make progress and submit tasks for review.
- Team Leads request changes or approve submitted work.
- The Administrator can configure optional transitions in **Organization → Status workflow**, but cannot remove the protected submission-and-review route.
- Every status transition and review decision is stored in task history.

## Dashboard and notifications

The Overview dashboard includes current priorities, project progress, workload/statistics, the task journey, recent activity, and notifications. Employees see **My Focus Today**; managers see team priorities, the project hub, blocker radar, and stale-update checks.

`NO_RECENT_UPDATES_DAYS` sets the inactivity threshold for manager alerts (default: `3`). An assignee’s activity is updated from assignment history, their comments, time entries, attachments, and progress/status actions.

Select the bell in the header to read notifications. Opening a notification marks it as read and opens its related task where applicable.

## Files and data

- Attachments: maximum **10 MB per file**, up to **5 files per upload**. Stored in `data/uploads` by default; set `UPLOADS_PATH` to change that directory.
- IDs: users, projects, tasks, and time entries use stable UUIDs.
- Database: PostgreSQL is required. A legacy `data/tasks.sqlite` file is not used.
- Privacy: the project has no keyboard, mouse, idle-time, screenshot, or application monitoring.

## API overview

All API routes start with `/api` and use the signed-in session cookie.

| Area | Main routes |
| --- | --- |
| Authentication | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Organisation | `GET /organization`, `POST /departments`, `POST /teams`, `POST /users` |
| Work planning | `GET/POST /projects`, `GET/POST /tasks`, `POST /brief-plans/generate`, `POST /tasks/brief-batch` |
| Task work | `PATCH /tasks/:taskId`, `PUT /tasks/:taskId/assignees`, `POST /tasks/:taskId/progress`, `POST /tasks/:taskId/submit` |
| Collaboration | `POST /tasks/:taskId/comments`, `POST /tasks/:taskId/attachments`, `GET /tasks/:taskId/history` |
| Review and blockers | `POST /tasks/:taskId/reviews`, `POST /tasks/:taskId/blockers`, `PATCH /blockers/:blockerId/resolve` |
| Reporting | `GET /dashboard`, `GET/POST /time-entries`, `GET /notifications` |
| Workflow | `GET/PUT /workflow` (Administrator only) |

The health endpoint is `GET /api/health`.

## Verification and development commands

```powershell
npm test
npm run build
```

The integration test suite needs `DATABASE_URL`. It creates an isolated PostgreSQL schema, exercises Administrator, Team Lead, and Employee permissions and workflow, then cleans up that test schema and test uploads.

Useful commands:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run frontend and API with file watching. |
| `npm run dev:api` | Run only the API. |
| `npm run dev:web` | Run only Vite. |
| `npm run build` | Create the production frontend bundle. |
| `npm start` | Run the production API/frontend server. |
| `npm run create-admin` | Interactively create the initial admin for an empty database. |
| `npm test` | Run automated tests. |

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string. |
| `PORT` | No | API port; defaults to `3000`. |
| `UPLOADS_PATH` | No | Attachment storage location; defaults to `data/uploads`. |
| `NO_RECENT_UPDATES_DAYS` | No | Days before an assignment is flagged as inactive; defaults to `3`. |
| `OLLAMA_URL` | Only for AI briefs | Local Ollama URL, such as `http://127.0.0.1:11434`. |
| `OLLAMA_MODEL` | Only for AI briefs | Installed Ollama model, such as `qwen2.5:3b`. |
| `BRIEF_PLAN_TIMEOUT_MS` | Only for AI briefs | Planner timeout; valid range is 10,000–180,000 ms. |

## Free hosted demo: Render + Neon

The hosted demo uses one Render **Web Service**. Express serves the Vite `dist` build and the API from that one service. The SPA fallback returns `index.html` for browser refreshes on client-side routes; `/api` routes never fall through to the frontend.

### Required Render settings

| Render field | Value |
| --- | --- |
| Runtime | Node |
| Node version | `22.12.0` (also pinned in `.nvmrc` and `package.json`) |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health-check path | `/api/health` |
| Instance count | One |

`--include=dev` is required because Vite is a build dependency. Render supplies `PORT`; the app reads it and binds to `0.0.0.0`.

### Required environment-variable names

Set these in Render's environment-variable UI; never commit their values.

| Name | Value guidance |
| --- | --- |
| `NODE_ENV` | Set exactly to `production`. |
| `HOSTED_DEMO` | Set exactly to `true`. This is the single hosted-demo switch. |
| `DATABASE_URL` | Neon pooled PostgreSQL URL with `sslmode=verify-full`. |
| `INITIAL_ADMIN_TOKEN` | Temporary, random, at least 32 characters; remove after the first admin exists. |
| `NO_RECENT_UPDATES_DAYS` | Optional positive integer; `3` is the default. |

Do not set `NODE_TLS_REJECT_UNAUTHORIZED=0`, an SSL `rejectUnauthorized: false` setting, or `sslmode=no-verify`. The database pool uses node-postgres with channel binding enabled; TLS uses Node's standard CA/hostname validation. Hosted-demo startup rejects a non-Neon URL or a URL without `sslmode=verify-full` before migrations can run.

### Neon setup

1. Create a new Neon project and database dedicated to this demo; do not reuse development, test, or production data.
2. Copy the pooled connection string from Neon and change/add its query parameter to `sslmode=verify-full`. Store it only as Render's `DATABASE_URL` secret.
3. Do not add any TLS-disabling environment variable or application configuration.
4. The first Render start automatically runs every numbered migration exactly once, tracked by `schema_migrations`, then seeds only workflow statuses/rules. Production/demo accounts are never seeded.

### Exact Render sequence

1. Push the reviewed source to a repository yourself; this project does not deploy automatically from your workstation.
2. In Render, choose **New → Web Service**, connect that repository, select the Node runtime and Free plan, and enter the settings above.
3. Add all required environment variables before the first deploy. Do not add `TEST_DATABASE_URL`, demo passwords, or Ollama settings.
4. Deploy. Check `GET /api/health` and open the Render URL. Refresh a non-root application page after signing in to verify SPA routing.
5. Create a first admin once. On the hosted sign-in screen, **Set up workspace** appears only while the database has no users and `INITIAL_ADMIN_TOKEN` is configured. Enter the setup key, name, email, and a 10-256-character password. The key is sent only in the request header and is never stored by the browser.

   Alternatively, create the first admin over HTTPS from PowerShell, without placing the token in a URL:

   ```powershell
   $headers = @{ "X-Orbit-Bootstrap-Token" = $env:INITIAL_ADMIN_TOKEN }
   $body = @{ name = "ADMIN_NAME"; email = "ADMIN_EMAIL"; password = "ADMIN_PASSWORD" } | ConvertTo-Json
   Invoke-RestMethod -Method Post -Uri "https://YOUR_SERVICE.onrender.com/api/bootstrap/admin" -Headers $headers -ContentType "application/json" -Body $body
   ```

   Set those PowerShell environment variables in the current terminal rather than writing their values into a command history or source file. The endpoint is unavailable unless the temporary token is configured and the `users` table is empty. It takes an advisory lock, so concurrent requests cannot make two first administrators.

6. Remove `INITIAL_ADMIN_TOKEN` in Render immediately after receiving `{ "ok": true }`, then redeploy or restart. The setup link automatically disappears after an account exists; sign in normally.

### Hosted-demo behavior and account recovery

- Uploading files is disabled because Render's local disk does not provide durable attachment storage. The UI and API both explain this.
- Create from brief is disabled because it requires a local Ollama service. It remains enabled in local development when Ollama is configured.
- The account menu includes **Change password**. It requires the current password, enforces the same 10–256-character policy used by account creation, keeps the current session, and revokes other sessions. Password attempts receive a temporary rate limit.
- There is deliberately no self-service forgotten-password email flow. For a demo, an existing administrator must set a replacement password through a controlled database/admin recovery procedure. Do not reset hashes manually unless you use the same salted scrypt format; a future production version should add verified email reset tokens and delivery.

### Test database rule

`npm test` always runs unit tests. Database integration tests run only when both `DATABASE_URL` and `TEST_DATABASE_URL` are supplied and identify different database origins or database names. The test runner launches the database suite with `DATABASE_URL` set to `TEST_DATABASE_URL`; it never falls back to the primary URL. If that proof is unavailable, integration tests are skipped.

