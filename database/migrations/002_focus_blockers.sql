ALTER TABLE task_assignees
    ADD COLUMN IF NOT EXISTS assigned_at TEXT,
    ADD COLUMN IF NOT EXISTS last_activity_at TEXT;

UPDATE task_assignees AS assignment
SET assigned_at = COALESCE(
    (
        SELECT MAX(history.created_at)
        FROM status_history AS history
        WHERE history.task_id = assignment.task_id
          AND history.employee_id = assignment.employee_id
          AND history.from_status = ''
          AND history.to_status = 'To Do'
          AND history.note = 'Task assigned'
    ),
    (SELECT task.created_at FROM tasks AS task WHERE task.id = assignment.task_id),
    CURRENT_TIMESTAMP::TEXT
)
WHERE assignment.assigned_at IS NULL;

UPDATE task_assignees AS assignment
SET last_activity_at = GREATEST(
    assignment.assigned_at,
    COALESCE(
        (
            SELECT MAX(history.created_at)
            FROM status_history AS history
            WHERE history.task_id = assignment.task_id
              AND history.employee_id = assignment.employee_id
              AND history.actor_id = assignment.employee_id
        ),
        assignment.assigned_at
    ),
    COALESCE(
        (
            SELECT MAX(comment.created_at)
            FROM comments AS comment
            WHERE comment.task_id = assignment.task_id
              AND comment.author_id = assignment.employee_id
        ),
        assignment.assigned_at
    ),
    COALESCE(
        (
            SELECT MAX(entry.created_at)
            FROM time_entries AS entry
            WHERE entry.task_id = assignment.task_id
              AND entry.employee_id = assignment.employee_id
        ),
        assignment.assigned_at
    ),
    COALESCE(
        (
            SELECT MAX(attachment.created_at)
            FROM attachments AS attachment
            WHERE attachment.task_id = assignment.task_id
              AND attachment.uploaded_by = assignment.employee_id
        ),
        assignment.assigned_at
    )
)
WHERE assignment.last_activity_at IS NULL;

ALTER TABLE task_assignees
    ALTER COLUMN assigned_at SET NOT NULL,
    ALTER COLUMN last_activity_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_assignments_activity
    ON task_assignees(status, last_activity_at);

CREATE TABLE IF NOT EXISTS task_blockers (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    employee_id TEXT NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL CHECK (reason IN ('Unclear brief', 'Waiting on someone', 'Technical issue', 'Other')),
    note TEXT NOT NULL DEFAULT '',
    raised_at TEXT NOT NULL,
    resolved_at TEXT,
    resolved_by TEXT REFERENCES users(id),
    resolution_note TEXT NOT NULL DEFAULT '',
    CHECK ((resolved_at IS NULL AND resolved_by IS NULL) OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL)),
    CHECK (reason <> 'Other' OR length(trim(note)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_blocker_per_assignment
    ON task_blockers(task_id, employee_id)
    WHERE resolved_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_open_blockers_oldest
    ON task_blockers(raised_at)
    WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS task_blocker_events (
    id TEXT PRIMARY KEY,
    blocker_id TEXT NOT NULL REFERENCES task_blockers(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    employee_id TEXT NOT NULL REFERENCES users(id),
    actor_id TEXT NOT NULL REFERENCES users(id),
    event_type TEXT NOT NULL CHECK (event_type IN ('raised', 'resolved')),
    reason TEXT NOT NULL CHECK (reason IN ('Unclear brief', 'Waiting on someone', 'Technical issue', 'Other')),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_blocker_events_task
    ON task_blocker_events(task_id, created_at);
