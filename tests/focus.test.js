import assert from "node:assert/strict";
import { test } from "node:test";
import { rankFocusAssignments } from "../src/server/focus.js";

const now = new Date("2026-11-25T18:29:00.000Z");
const assignment = (overrides = {}) => ({
  id: "task-1",
  title: "Test assignment",
  assignment_status: "To Do",
  priority: "Low",
  deadline: null,
  created_at: "2026-11-20T10:00:00.000Z",
  has_open_blocker: false,
  ...overrides,
});

test("focus scores add status, highest due-date, and priority weights", () => {
  const [changesOverdue, dueToday, dueInTwoDays, dueLater] = rankFocusAssignments([
    assignment({ id: "changes", assignment_status: "Changes Requested", priority: "Urgent", deadline: "2026-11-24" }),
    assignment({ id: "today", priority: "High", deadline: "2026-11-25" }),
    assignment({ id: "two-days", priority: "Medium", deadline: "2026-11-27" }),
    assignment({ id: "later", priority: "Urgent", deadline: "2026-11-28" }),
  ], now, 10);

  assert.equal(changesOverdue.focus_score, 120);
  assert.deepEqual(changesOverdue.focus_reasons, ["Changes requested", "Overdue", "Urgent priority"]);
  assert.equal(dueToday.focus_score, 55);
  assert.deepEqual(dueToday.focus_reasons, ["Due today", "High priority"]);
  assert.equal(dueInTwoDays.focus_score, 30);
  assert.deepEqual(dueInTwoDays.focus_reasons, ["Due in 2 days", "Medium priority"]);
  assert.equal(dueLater.focus_score, 30);
  assert.deepEqual(dueLater.focus_reasons, ["Urgent priority"]);
});

test("focus uses the Asia/Kolkata calendar date", () => {
  const afterMidnightInKolkata = new Date("2026-11-25T18:31:00.000Z");
  const [task] = rankFocusAssignments([
    assignment({ deadline: "2026-11-25" }),
  ], afterMidnightInKolkata);

  assert.equal(task.focus_score, 50);
  assert.equal(task.focus_reasons[0], "Overdue");
});

test("focus excludes completed, review, approved, and blocked assignments", () => {
  const ranked = rankFocusAssignments([
    assignment({ id: "completed", assignment_status: "Completed" }),
    assignment({ id: "review", assignment_status: "In Review" }),
    assignment({ id: "approved", assignment_status: "Approved" }),
    assignment({ id: "blocked", has_open_blocker: true }),
    assignment({ id: "changes", assignment_status: "Changes Requested" }),
  ], now, 10);

  assert.deepEqual(ranked.map((task) => task.id), ["changes"]);
});

test("focus breaks equal-score ties by deadline, then task age, with no deadline last", () => {
  const ranked = rankFocusAssignments([
    assignment({ id: "later-deadline-oldest", deadline: "2026-12-30", created_at: "2020-01-01T00:00:00.000Z" }),
    assignment({ id: "same-date-newer", deadline: "2026-12-29", created_at: "2025-01-01T00:00:00.000Z" }),
    assignment({ id: "same-date-oldest", deadline: "2026-12-29", created_at: "2020-01-01T00:00:00.000Z" }),
    assignment({ id: "no-deadline-oldest", deadline: null, created_at: "2010-01-01T00:00:00.000Z" }),
  ], now, 10);

  assert.deepEqual(ranked.map((task) => task.id), [
    "same-date-oldest",
    "same-date-newer",
    "later-deadline-oldest",
    "no-deadline-oldest",
  ]);
});

test("focus returns at most the requested number of assignments", () => {
  const ranked = rankFocusAssignments(
    Array.from({ length: 5 }, (_, index) => assignment({ id: `task-${index}` })),
    now,
  );
  assert.equal(ranked.length, 3);
});
