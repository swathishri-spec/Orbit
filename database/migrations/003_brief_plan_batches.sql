CREATE TABLE IF NOT EXISTS brief_plan_batches (
    idempotency_key TEXT PRIMARY KEY,
    created_by TEXT NOT NULL REFERENCES users(id),
    request_hash TEXT NOT NULL,
    result_json JSONB NOT NULL DEFAULT '{}'::JSONB,
    notifications_sent_at TEXT,
    created_at TEXT NOT NULL
);
