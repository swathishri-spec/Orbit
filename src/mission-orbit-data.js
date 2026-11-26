const priorityOrder = ["Urgent", "High", "Medium", "Low"];
const dayMilliseconds = 24 * 60 * 60 * 1000;

export const orbitRings = [
  { label: "Overdue", urgency: 0, radiusX: 0.2, radiusY: 0.18, rotation: -8 },
  { label: "Today", urgency: 1, radiusX: 0.3, radiusY: 0.27, rotation: 7 },
  { label: "Next 2 days", urgency: 2, radiusX: 0.39, radiusY: 0.35, rotation: -5 },
  { label: "Later / no date", urgency: 3, radiusX: 0.445, radiusY: 0.405, rotation: 4 },
];

export function orbitRingGeometry(width, height) {
  const centerX = width / 2;
  const centerY = height / 2;
  return orbitRings.map((ring) => ({
    ...ring,
    centerX,
    centerY,
    rx: width * ring.radiusX,
    ry: height * ring.radiusY,
  }));
}

export function kolkataDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function dateOrdinal(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
  const [year, month, day] = value.split("-").map(Number);
  const timestamp = Date.UTC(year, month - 1, day);
  return new Date(timestamp).toISOString().slice(0, 10) === value
    ? Math.floor(timestamp / dayMilliseconds)
    : null;
}

export function orbitUrgency(deadline, today = kolkataDate()) {
  const deadlineDay = dateOrdinal(deadline);
  const todayDay = dateOrdinal(today);
  if (deadlineDay === null || todayDay === null) return 4;
  const daysUntil = deadlineDay - todayDay;
  if (daysUntil < 0) return 0;
  if (daysUntil === 0) return 1;
  if (daysUntil <= 2) return 2;
  return 3;
}

export function orbitTaskStatus(task, role) {
  return role === "employee" ? task.viewer_status || task.status : task.status;
}

export function prepareOrbitTasks(tasks, role, today = kolkataDate(), limit = 12) {
  const unfinished = tasks
    .map((task) => ({
      ...task,
      orbitStatus: orbitTaskStatus(task, role),
      urgency: orbitUrgency(task.deadline, today),
      priorityRank: priorityOrder.indexOf(task.priority) < 0
        ? priorityOrder.length
        : priorityOrder.indexOf(task.priority),
      blockerCount: Number(task.open_blocker_count || 0),
    }))
    .filter((task) => task.orbitStatus !== "Completed")
    .sort((first, second) =>
      first.urgency - second.urgency
      || first.priorityRank - second.priorityRank
      || (first.deadline || "").localeCompare(second.deadline || "")
      || first.id.localeCompare(second.id));

  return {
    tasks: unfinished.slice(0, limit),
    totalCount: unfinished.length,
    hiddenCount: Math.max(0, unfinished.length - limit),
  };
}

export function layoutOrbitTasks(tasks, width, height) {
  if (width < 240 || height < 220) return { planets: [], crowded: tasks.length > 0 };
  const placed = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const sizeByPriority = { Urgent: 42, High: 37, Medium: 32, Low: 27 };
  const rings = orbitRingGeometry(width, height);
  const groups = rings.map(() => []);
  tasks.forEach((task) => {
    const urgency = Number.isFinite(task.urgency) ? Math.max(0, task.urgency) : groups.length - 1;
    groups[Math.min(urgency, groups.length - 1)].push(task);
  });

  for (let ringIndex = 0; ringIndex < groups.length; ringIndex += 1) {
    const ringTasks = groups[ringIndex];
    const ring = rings[ringIndex];
    for (let index = 0; index < ringTasks.length; index += 1) {
      const task = ringTasks[index];
      const size = 44;
      const visualSize = sizeByPriority[task.priority] || 32;
      const edge = size / 2 + 9;
      let position = null;
      for (let attempt = 0; attempt < 720 && !position; attempt += 1) {
        const angle = -Math.PI / 2 + ((index + 0.5) * Math.PI * 2 / ringTasks.length) + attempt * goldenAngle;
        const localX = Math.cos(angle) * ring.rx;
        const localY = Math.sin(angle) * ring.ry;
        const rotation = ring.rotation * Math.PI / 180;
        const x = ring.centerX + localX * Math.cos(rotation) - localY * Math.sin(rotation);
        const y = ring.centerY + localX * Math.sin(rotation) + localY * Math.cos(rotation);
        if (x < edge || x > width - edge || y < edge || y > height - edge) continue;
        if (Math.hypot(x - ring.centerX, y - ring.centerY) < 39 + size / 2) continue;
        const overlaps = placed.some((other) =>
          Math.hypot(x - other.x, y - other.y) < (size + other.size) / 2 + 12);
        if (!overlaps) position = { x, y };
      }

      if (!position) return { planets: [], crowded: true };
      placed.push({ task, ...position, size, visualSize, ringIndex });
    }
  }

  return {
    planets: placed.sort((first, second) =>
      first.task.urgency - second.task.urgency
      || first.task.priorityRank - second.task.priorityRank
      || first.task.id.localeCompare(second.task.id)),
    crowded: false,
  };
}
