import { spawnSync } from "node:child_process";

const run = (args, env = process.env) => {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status || 1);
};

run(["--test", "tests/brief-task-planner.test.js", "tests/focus.test.js", "tests/mission-orbit.test.js"]);

const testUrl = process.env.TEST_DATABASE_URL;
const primaryUrl = process.env.DATABASE_URL;
let safe = false;
try {
  const testDatabase = new URL(testUrl);
  const primaryDatabase = primaryUrl ? new URL(primaryUrl) : null;
  safe = Boolean(testUrl && primaryUrl) && (testDatabase.origin !== primaryDatabase.origin || testDatabase.pathname !== primaryDatabase.pathname);
} catch { safe = false; }

if (!safe) {
  console.log("Skipping database integration tests: DATABASE_URL and TEST_DATABASE_URL must both be set and identify separate databases.");
  process.exit(0);
}
run(["--test", "tests/bootstrap.test.js", "tests/workflow.test.js"], { ...process.env, DATABASE_URL: testUrl, TEST_DATABASE_URL: testUrl });
