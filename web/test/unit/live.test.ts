// The live tier without a service: with MIKOSHI_URL unset its walk skips, and runs nothing; the
// address it takes from MIKOSHI_URL; and the path a dataset file's context has once the live steps
// have run, which a rename or a move of an ancestor carries along.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { afterSteps } from "../live/support/dataset.ts";
import type { LiveStep } from "../live/support/dataset.ts";
import { target } from "../live/support/mikoshi.ts";

test("with MIKOSHI_URL unset, the live tier's walk skips", () => {
  const env = { ...process.env };
  delete env.MIKOSHI_URL;
  delete env.NODE_TEST_CONTEXT;
  const walk = fileURLToPath(new URL("../live/demo.test.ts", import.meta.url));
  const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", walk], {
    env,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /# SKIP MIKOSHI_URL is unset/);
  assert.match(run.stdout, /^# tests 1$/m);
  assert.match(run.stdout, /^# skipped 1$/m);
});

test("the live tier's address is MIKOSHI_URL's, localhost:8080 when it is empty, and none when it is unset", () => {
  assert.equal(target({}), undefined);
  assert.equal(target({ MIKOSHI_URL: "" }), "http://localhost:8080");
  assert.equal(target({ MIKOSHI_URL: "http://127.0.0.1:9090/" }), "http://127.0.0.1:9090");
});

const STEPS: LiveStep[] = [
  { op: "create", path: "share/intelligence/vlf-channel-shift" },
  { op: "rename", path: "share/information-operations", name: "information-advantage" },
  { op: "move", path: "share/operations-planning/exercise-quiet-harbor", parent: "share" },
];

test("a file's context path after the live steps follows a move and a rename, and leaves others", () => {
  assert.equal(
    afterSteps("share/operations-planning/exercise-quiet-harbor", STEPS),
    "share/exercise-quiet-harbor",
  );
  assert.equal(
    afterSteps("share/operations-planning/exercise-quiet-harbor/annex", STEPS),
    "share/exercise-quiet-harbor/annex",
  );
  assert.equal(
    afterSteps("share/information-operations/leaflets", STEPS),
    "share/information-advantage/leaflets",
  );
  assert.equal(afterSteps("share/psyops", STEPS), "share/psyops");
  assert.equal(afterSteps("share/operations-planning", STEPS), "share/operations-planning");
  assert.equal(
    afterSteps("share/information-operations-archive", STEPS),
    "share/information-operations-archive",
  );
  assert.equal(afterSteps("tour", [{ op: "rename", path: "tour", name: "walk" }]), "walk");
});
