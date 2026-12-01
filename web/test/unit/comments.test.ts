import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";

const script = join(import.meta.dirname, "../../../scripts/check/comments.sh");
const scratches: string[] = [];

after(() => {
  for (const scratch of scratches) rmSync(scratch, { recursive: true, force: true });
});

function runStep(files: Record<string, string>, untracked: Record<string, string> = {}) {
  const repo = mkdtempSync(join(tmpdir(), "comments-"));
  scratches.push(repo);
  const write = (entries: Record<string, string>) => {
    for (const [path, text] of Object.entries(entries)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
  };
  const step = join(repo, "scripts/check/comments.sh");
  mkdirSync(dirname(step), { recursive: true });
  copyFileSync(script, step);
  write(files);
  spawnSync("git", ["init", "-q"], { cwd: repo });
  spawnSync("git", ["add", "."], { cwd: repo });
  write(untracked);
  const run = spawnSync(step, { cwd: repo, encoding: "utf8" });
  return { status: run.status, lines: run.stdout.split("\n").filter(Boolean) };
}

const fill = (prefix: string, width: number) => prefix + "x".repeat(width - prefix.length);
const failure = (path: string, line: number, width: number) =>
  `${path}:${line}: comment is ${width} columns; rewrap it to 100`;

describe("the comments step", () => {
  test("fails on an over-long // line, naming the file and line", () => {
    const run = runStep({ "src/a.ts": `const a = 1;\n${fill("// ", 101)}\n` });
    assert.equal(run.status, 1);
    assert.deepEqual(run.lines, [failure("src/a.ts", 2, 101)]);
  });

  test("fails on an over-long trailing // comment", () => {
    const run = runStep({ "src/a.js": `${fill("const a = 1; // ", 104)}\n` });
    assert.deepEqual(run.lines, [failure("src/a.js", 1, 104)]);
  });

  test("fails on each over-long line of a CSS block comment", () => {
    const sheet = `/*\n${fill(" * ", 101)}\n${fill("   ", 102)}\n */\n${fill(":host { --a: ", 120)}\n`;
    const run = runStep({ "src/a.css": sheet });
    assert.equal(run.status, 1);
    assert.deepEqual(run.lines, [failure("src/a.css", 2, 101), failure("src/a.css", 3, 102)]);
  });

  test("fails on an over-long shell # line, a file task without an extension included", () => {
    const task = `#!/usr/bin/env bash\n${fill("# ", 101)}\n${fill("echo a # ", 103)}\n`;
    const run = runStep({ "scripts/a.sh": `${fill("  # ", 105)}\n`, "mise-tasks/a": task });
    assert.equal(run.status, 1);
    assert.deepEqual(run.lines, [
      failure("mise-tasks/a", 2, 101),
      failure("mise-tasks/a", 3, 103),
      failure("scripts/a.sh", 1, 105),
    ]);
  });

  test("fails on an over-long TOML # line", () => {
    const run = runStep({ "mise.toml": `[tools]\n${fill("# ", 101)}\n` });
    assert.equal(run.status, 1);
    assert.deepEqual(run.lines, [failure("mise.toml", 2, 101)]);
  });

  test("passes a comment line of 100 columns, counted in characters", () => {
    const run = runStep({
      "src/a.ts": `${fill("// ", 100)}\n${"// " + "é".repeat(97)}\n`,
      "src/a.css": `/* ${"x".repeat(94)} */\n`,
      "a.toml": `${fill("# ", 100)}\n`,
    });
    assert.deepEqual(run, { status: 0, lines: [] });
  });

  test("passes a #MISE line of any length", () => {
    const task = `#!/usr/bin/env bash\n${fill('#MISE description="', 140)}"\n`;
    const run = runStep({ "mise-tasks/a": task });
    assert.deepEqual(run, { status: 0, lines: [] });
  });

  test("passes a long code line that isn't a comment", () => {
    const run = runStep({
      "src/a.ts": `${fill('const url = "https://example.com/', 110)}";\n`,
      "src/b.js": `${fill('const glob = "test/unit/*.test.ts', 110)}";\n${fill("const b = ", 105)}\n`,
      "scripts/a.sh": `${fill('echo "$# ${#a[@]} ', 110)}"\n`,
      "a.toml": `${fill('run = "a#b ', 110)}"\n`,
    });
    assert.deepEqual(run, { status: 0, lines: [] });
  });

  test("passes a file git doesn't track", () => {
    const run = runStep({ "src/a.ts": "" }, { "dist/a.js": `${fill("// ", 120)}\n` });
    assert.deepEqual(run, { status: 0, lines: [] });
  });
});
