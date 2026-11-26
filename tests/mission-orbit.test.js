import test from "node:test";
import assert from "node:assert/strict";
import { layoutOrbitTasks, orbitRingGeometry, orbitRings, orbitTaskStatus, orbitUrgency, prepareOrbitTasks } from "../src/mission-orbit-data.js";

test("classifies task dates into urgency bands using the supplied Kolkata day", () => {
  assert.deepEqual(
    ["2026-11-25", "2026-11-26", "2026-11-28", "2026-11-29", null]
      .map((deadline) => orbitUrgency(deadline, "2026-11-26")),
    [0, 1, 2, 3, 4],
  );
});

test("uses each employee assignment status and limits only unfinished map tasks", () => {
  const tasks = [
    { id: "shared", status: "In Progress", viewer_status: "Completed", priority: "Urgent", deadline: null },
    { id: "review", status: "In Review", viewer_status: "In Review", priority: "High", deadline: "2026-11-26" },
    { id: "done", status: "Completed", viewer_status: "Completed", priority: "Low", deadline: "2026-11-25" },
  ];

  assert.equal(orbitTaskStatus(tasks[0], "employee"), "Completed");
  assert.equal(orbitTaskStatus(tasks[0], "team_lead"), "In Progress");
  assert.deepEqual(prepareOrbitTasks(tasks, "employee", "2026-11-26").tasks.map((task) => task.id), ["review"]);
  assert.deepEqual(prepareOrbitTasks(tasks, "team_lead", "2026-11-26").tasks.map((task) => task.id), ["review", "shared"]);
});

test("sorts urgency before priority and reports the hidden count", () => {
  const tasks = [
    { id: "later-urgent", status: "To Do", priority: "Urgent", deadline: "2026-11-30" },
    { id: "today-low", status: "To Do", priority: "Low", deadline: "2026-11-26" },
    { id: "today-urgent", status: "To Do", priority: "Urgent", deadline: "2026-11-26" },
  ];
  const result = prepareOrbitTasks(tasks, "team_lead", "2026-11-26", 2);

  assert.deepEqual(result.tasks.map((task) => task.id), ["today-urgent", "today-low"]);
  assert.equal(result.totalCount, 3);
  assert.equal(result.hiddenCount, 1);
});

test("completed assignments produce no active planets", () => {
  const result = prepareOrbitTasks([
    { id: "done", status: "Completed", priority: "Urgent", deadline: null },
  ], "admin", "2026-11-26");

  assert.deepEqual(result.tasks, []);
  assert.equal(result.totalCount, 0);
  assert.equal(result.hiddenCount, 0);
});

test("planet layouts keep clickable planets separated or explicitly report crowding", () => {
  const tasks = Array.from({ length: 12 }, (_, index) => ({
    id: `task-${index}`,
    priority: ["Urgent", "High", "Medium", "Low"][index % 4],
  }));
  const result = layoutOrbitTasks(tasks, 620, 460);

  assert.equal(result.crowded, false);
  for (let index = 0; index < result.planets.length; index += 1) {
    for (let nextIndex = index + 1; nextIndex < result.planets.length; nextIndex += 1) {
      const first = result.planets[index];
      const second = result.planets[nextIndex];
      assert.ok(Math.hypot(first.x - second.x, first.y - second.y) >= (first.size + second.size) / 2 + 10);
    }
  }
});

test("urgency bands place planets on four aligned ellipse rings", () => {
  const tasks = [0, 1, 2, 3, 4].map((urgency) => ({
    id: `urgency-${urgency}`,
    urgency,
    priority: "Medium",
    priorityRank: 2,
  }));
  const width = 560;
  const height = 420;
  const rings = orbitRingGeometry(width, height);
  const result = layoutOrbitTasks(tasks, width, height);

  assert.equal(orbitRings.length, 4);
  assert.equal(result.crowded, false);
  for (const planet of result.planets) {
    const ringIndex = Math.min(planet.task.urgency, 3);
    const ring = rings[ringIndex];
    const rotation = ring.rotation * Math.PI / 180;
    const dx = planet.x - ring.centerX;
    const dy = planet.y - ring.centerY;
    const localX = dx * Math.cos(rotation) + dy * Math.sin(rotation);
    const localY = -dx * Math.sin(rotation) + dy * Math.cos(rotation);
    assert.ok(Math.abs((localX / ring.rx) ** 2 + (localY / ring.ry) ** 2 - 1) < 1e-10);
    assert.equal(planet.ringIndex, ringIndex);
  }
});
