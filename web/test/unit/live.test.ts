// The live tier without a service: with MIKOSHI_URL unset its walk skips, and runs nothing; the
// address it takes from MIKOSHI_URL; the path a dataset file's context has once the live steps
// have run, which a rename or a move of an ancestor carries along; and its own dataset definition:
// where the tier finds it and its files, that each file has the content the definition pins, and
// that a `dataset tree reset` with it matches nothing of the demo's, by a prefix on every name the
// reset matches, and against the demo's definition where capstone-data-intelligence's checkout is
// beside this repository's or at CAPSTONE_ROOT.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  afterSteps,
  contentPath,
  covering,
  definitionPath,
  readDataset,
} from "../live/support/dataset.ts";
import type { Dataset, LiveStep } from "../live/support/dataset.ts";
import { target } from "../live/support/mikoshi.ts";
import { ROOT } from "../live/support/stack.ts";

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

const PREFIX = "mikoshi-live";
const OWN = readDataset(definitionPath({}));
const DEMO = join(
  process.env.CAPSTONE_ROOT || join(ROOT, "..", "capstone-data-intelligence"),
  "dataset/dataset.json",
);

const matchedByReset = ({ contexts, files, records = [] }: Dataset): string[] => [
  ...contexts.map(({ name }) => `context ${name}`),
  ...files.map(({ name }) => `file ${name}`),
  ...records.map(({ id }) => `record ${id}.json`),
];

test("the live tier's own definition has a file to upload live and each kind of live step", () => {
  assert.ok(OWN.files.some((file) => file.live));
  assert.deepEqual(OWN.live_steps?.map(({ op }) => op).sort(), ["create", "move", "rename"]);
});

test("each file of the live tier's own definition has the SHA-256 the definition pins", () => {
  for (const file of OWN.files) {
    const content = readFileSync(contentPath(file, {}));
    assert.equal(createHash("sha256").update(content).digest("hex"), file.sha256, file.name);
  }
});

test("every name a reset with the live tier's own definition matches starts with its prefix", () => {
  const names = matchedByReset(OWN);
  assert.ok(names.length > 0);
  for (const name of names) assert.match(name, new RegExp(`^(context|file|record) ${PREFIX}`));
});

test(
  "a reset with the live tier's own definition matches no name of the demo's",
  { skip: !existsSync(DEMO) && `no demo definition at ${DEMO}` },
  () => {
    const demo = new Set(matchedByReset(readDataset(DEMO)));
    assert.ok(demo.size > 0);
    assert.deepEqual(
      matchedByReset(OWN).filter((name) => demo.has(name)),
      [],
    );
  },
);

test("DATASET_DEFINITION and DATASET_CACHE point the live tier at another dataset", () => {
  const file = { name: "order.md", sha256: "0ba9" };
  const elsewhere = { DATASET_DEFINITION: "/other/dataset.json" };
  assert.equal(definitionPath(elsewhere), "/other/dataset.json");
  assert.equal(contentPath(file, elsewhere), "/other/.cache/0ba9");
  assert.equal(contentPath(file, { ...elsewhere, DATASET_CACHE: "/cache" }), "/cache/0ba9");
  assert.equal(contentPath(file, { DATASET_CACHE: "/cache" }), "/cache/0ba9");
});

test("the context covering the uploads is the deepest that every path shares", () => {
  assert.equal(covering(["share/psyops", "share/exercise-quiet-harbor"]), "share");
  assert.equal(covering(["share/psyops", "share/psyops/leaflets"]), "share/psyops");
  assert.equal(covering(["share/psyops/leaflets", "share/psyops"]), "share/psyops");
  assert.equal(covering(["share", "share-archive"]), "");
  assert.equal(covering([]), "");
});
