const focusWeights = Object.freeze({
  changesRequested: 40,
  overdue: 50,
  dueToday: 35,
  dueSoon: 20,
  priority: Object.freeze({ Urgent: 30, High: 20, Medium: 10, Low: 0 }),
});

const excludedStatuses = new Set(["Completed", "In Review", "Approved"]);
const dayMilliseconds = 24 * 60 * 60 * 1000;

function dateInKolkata(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type) => parts.find((value) => value.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function dateOrdinal(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== value) return null;
  return Math.floor(date.getTime() / dayMilliseconds);
}

function focusScore(assignment, now = new Date()) {
  const status = assignment.assignment_status || assignment.viewer_status || assignment.status;
  if (excludedStatuses.has(status) || assignment.has_open_blocker) return null;

  let score = status === "Changes Requested" ? focusWeights.changesRequested : 0;
  const reasons = [];
  if (status === "Changes Requested") reasons.push("Changes requested");

  const todayOrdinal = dateOrdinal(dateInKolkata(now));
  const deadlineOrdinal = dateOrdinal(assignment.deadline);
  if (deadlineOrdinal === null) {
    reasons.push("No due date");
  } else {
    const daysUntilDeadline = deadlineOrdinal - todayOrdinal;
    if (daysUntilDeadline < 0) {
      score += focusWeights.overdue;
      reasons.push("Overdue");
    } else if (daysUntilDeadline === 0) {
      score += focusWeights.dueToday;
      reasons.push("Due today");
    } else if (daysUntilDeadline <= 2) {
      score += focusWeights.dueSoon;
      reasons.push(daysUntilDeadline === 1 ? "Due tomorrow" : "Due in 2 days");
    }
  }

  const priorityScore = focusWeights.priority[assignment.priority];
  if (priorityScore === undefined) return null;
  score += priorityScore;
  reasons.push(`${assignment.priority} priority`);

  return { score, reasons };
}

function compareNullableDates(first, second) {
  if (!first && !second) return 0;
  if (!first) return 1;
  if (!second) return -1;
  return first.localeCompare(second);
}

export function rankFocusAssignments(assignments, now = new Date(), limit = 3) {
  return assignments
    .map((assignment) => {
      const result = focusScore(assignment, now);
      return result ? { ...assignment, focus_score: result.score, focus_reasons: result.reasons } : null;
    })
    .filter(Boolean)
    .sort((first, second) =>
      second.focus_score - first.focus_score
      || compareNullableDates(first.deadline, second.deadline)
      || first.created_at.localeCompare(second.created_at)
      || first.id.localeCompare(second.id))
    .slice(0, limit);
}
