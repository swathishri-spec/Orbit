# Orbit team task workspace

Orbit is a role-based task assignment and review workspace for administrators, Team Leads, and employees. It uses React/Vite, an Express API, and PostgreSQL. The same task records power table, board, calendar, list, and personal task views.

## Run locally

Requires Node.js 20.19+ or 22.12+.

```powershell
npm install
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://127.0.0.1:5173`). The API runs on `http://127.0.0.1:3000`. To build and serve the production UI with the API:

```powershell
npm run build
npm start
```

Set `DATABASE_URL` to a PostgreSQL connection string before starting the API. The server applies numbered SQL migrations in `database/migrations` and tracks them in `schema_migrations`. On an existing database without migration records, the idempotent initial migration is applied once before newer migrations. The server does not seed users or application data in normal startup. Uploaded files are stored in `data/uploads`; set `UPLOADS_PATH` or `PORT` to customize these locations. A legacy SQLite file in `data/tasks.sqlite` is not used by the PostgreSQL runtime.

## Create the first administrator

Before signing in to a new, empty database, run:

```powershell
npm run create-admin
```

The command prompts for the administrator's name, email, and password. Password input is masked. It creates an administrator only if the users table is empty; it will not change existing database records. After creation, use that email and password on the sign-in page.

## Hosted demo (Render + Neon)

Use one Render Node Web Service. Set the build command to `npm ci --include=dev && npm run build` and the start command to `npm start`. Node is pinned to 22.12.x through `.nvmrc` and `package.json`. The Express server listens on `0.0.0.0` and Render's assigned `PORT`, serves `dist`, and falls back to `index.html` for non-API GET requests.

Render deployments must set `NODE_ENV=production` and `HOSTED_DEMO=true`; startup fails before connecting to PostgreSQL if either is missing. Set `DATABASE_URL` to the Neon connection URL with `sslmode=verify-full`. Do not set `NODE_TLS_REJECT_UNAUTHORIZED=0` or use `sslmode=no-verify`.

To create the first admin without a Render shell, temporarily set a random `INITIAL_ADMIN_TOKEN` with at least 32 characters. Make one HTTPS `POST /api/bootstrap/admin` request with the token in the `X-Orbit-Bootstrap-Token` header and `name`, `email`, and `password` in the JSON body. It works only when the database has no users, is rate limited, and serializes concurrent attempts. Remove `INITIAL_ADMIN_TOKEN` as soon as the account is created.

Hosted-demo mode intentionally disables attachments (Render local files are not persistent) and Create from brief (it requires local Ollama). Both remain available locally. See `DOCUMENTATION.md` for exact setup steps and the required variable names.

## Workflow and permissions

- Administrators manage departments, teams, Team Leads, employee accounts, reporting relationships, and the task workflow.
- Team Leads can access and manage work only in teams where they are assigned as a lead. They create projects and tasks, assign or reassign employees, and review submitted work.
- Employees only see tasks assigned to them. They can post progress, comments, attachments, and time entries, then submit work for review. Approval and completion are reserved for the Team Lead review path.
- Multi-assignee tasks keep a separate status and progress value for each employee. A task is complete when all assignees are approved.
- Employee Overview includes **My Focus Today**, ranked from each employee's own assignment status, priority, and deadline. It excludes completed, in-review, approved, and blocked assignments. Date scoring uses the Asia/Kolkata calendar day.
- Employees can raise one open blocker per assignment and resolve it themselves. Team Leads see blockers only in teams they lead; Administrators can see blockers across teams. The Overview also flags eligible assignments without recent assignee activity.
- `NO_RECENT_UPDATES_DAYS` configures the inactivity window (default `3`). Existing activity is backfilled from assignment history, employee-authored comments, time entries, and attachments; where old assignment history is missing, task creation time is an approximation.
- Status changes and review decisions are recorded in task history. Administrators can configure optional progress and resubmission transitions; employee submission and Team Lead review remain required.
- Attachments are limited to 10 MB per file. No keyboard, mouse, idle, screenshot, or application monitoring is implemented.

## Create tasks from a brief

Team Leads and Administrators can generate a draft plan from the Tasks page. Drafts are editable and are not saved until the user selects tasks, chooses team-member assignees, and confirms creation. Subtasks are stored as child tasks and inherit the selected assignees. Batch creation is transactional and safe to retry; assignment notifications are recorded only after the tasks commit.

The planner uses only a local Ollama server. The application does not call a cloud AI service and does not download models automatically. The suggested model is `qwen2.5:3b` (about 1.9 GB). To install it explicitly:

```powershell
ollama pull qwen2.5:3b
```

Start the Ollama desktop app, or run `ollama serve` if no Ollama service is already running. The server `.env` uses:

```dotenv
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:3b
BRIEF_PLAN_TIMEOUT_MS=90000
```

These settings are also documented in `.env.example`. The local AI URL is restricted to loopback addresses. Briefs are limited to 10,000 characters; a plan can contain up to 12 tasks and 8 subtasks per task. If the model is unavailable, manual task creation remains available.

## API

All routes are under `/api`. Sign-in returns a same-site, HTTP-only session cookie. Important routes include:

- `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- `GET /organization`, `POST /departments`, `POST /teams`, `POST /users`
- `GET|POST /projects`, `GET|POST /tasks`, `POST /brief-plans/generate`, `POST /tasks/brief-batch`, `PATCH /tasks/:taskId`
- `PUT /tasks/:taskId/assignees`, `POST /tasks/:taskId/progress`, `POST /tasks/:taskId/submit`
- `POST /tasks/:taskId/reviews`, `POST /tasks/:taskId/comments`, `POST /tasks/:taskId/attachments`
- `GET /dashboard`, `GET|POST /time-entries`, `GET /notifications`
- `GET|PUT /workflow` (Administrator only)

Task, employee, project, and time-entry IDs are stable UUIDs for future integrations.

## Verify

```powershell
npm test
npm run build
```

The integration tests create and clean up an isolated PostgreSQL schema, then sign in separately as Administrator, Team Lead, and Employee and exercise assignment, scoped access, progress, submission, change requests, resubmission, approval, notifications, attachments, and time entries. They require a reachable `DATABASE_URL`.
