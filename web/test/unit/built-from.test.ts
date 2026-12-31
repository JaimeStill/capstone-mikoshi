// The hold on a stale build, over a small client of its own in TMPDIR: a build of the sources as
// they are passes, whatever their times, and beside the lock an editor leaves in them; a source
// changed, added, removed, or renamed since the build, though its time says it is older, refuses
// it, as do a build that says nothing of what it was made from and no build at all, each naming the
// command that builds the client.

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { build } from "vite";

import { builtFrom, requireBuilt } from "../../scripts/built-from.ts";

let root: string;
const at = (path: string) => join(root, path);
const dist = () => at("dist");
const OLD = new Date("2020-01-01T00:00:00Z");

function write(path: string, text: string) {
  writeFileSync(at(path), text);
  utimesSync(at(path), OLD, OLD);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "built-from-"));
  mkdirSync(at("src/views"), { recursive: true });
  write("src/main.ts", 'console.log("main");\n');
  write("src/views/chat.ts", "export {};\n");
  write("package.json", "{}\n");
  await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [builtFrom(root)],
    build: { rolldownOptions: { input: at("src/main.ts") } },
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const refuses = (why: RegExp) => {
  assert.throws(() => requireBuilt(dist(), root), why);
  assert.throws(() => requireBuilt(dist(), root), /; run mise run client:build$/);
};

test("a build of the sources as they are passes, whatever their times", () => {
  requireBuilt(dist(), root);
  const later = new Date(Date.now() + 60_000);
  utimesSync(at("src/main.ts"), later, later);
  requireBuilt(dist(), root);
});

test("a lock that an editor leaves in the sources refuses nothing", () => {
  symlinkSync("nobody@nowhere", at("src/.#main.ts"));
  requireBuilt(dist(), root);
});

const CHANGES: Record<string, () => void> = {
  changed: () => write("src/views/chat.ts", "export {}\n;"),
  added: () => write("src/views/item.ts", ""),
  removed: () => rmSync(at("src/views/chat.ts")),
  renamed: () => renameSync(at("src/views/chat.ts"), at("src/views/chats.ts")),
  "changed in their packages": () => write("package.json", "[]\n"),
  "changed in their install's settings": () => write("pnpm-workspace.yaml", "overrides: {}\n"),
};

for (const [name, change] of Object.entries(CHANGES)) {
  test(`a build whose sources are ${name} since is refused, however old they look`, () => {
    change();
    refuses(/wasn't built from the sources as they are now/);
  });
}

test("a build that doesn't say what it was made from is refused", () => {
  rmSync(at("dist/.vite"), { recursive: true });
  refuses(/wasn't built from the sources as they are now/);
});

test("no build is refused", () => {
  rmSync(dist(), { recursive: true });
  refuses(/isn't built/);
});
