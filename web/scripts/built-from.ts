// What a build was made from: the digest of its sources, which vite.config.ts writes into the
// build and the browser tier holds the build to, so that no test runs on a build of other sources.
// It is read from the files' contents, never their times, which a checkout or a merge can leave
// older than the build.
// See README.md

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { Plugin } from "vite";

const SOURCES = [
  "src",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/built-from.ts",
  "tsconfig.json",
  "vite.config.ts",
];
const BUILT_FROM = ".vite/built-from.txt";

function filesOf(source: string): string[] {
  if (!existsSync(source)) return [];
  if (!statSync(source).isDirectory()) return [source];
  return readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

function digestOf(root: string): string {
  const digest = createHash("sha256");
  for (const source of SOURCES) {
    for (const path of filesOf(join(root, source))) {
      const bytes = readFileSync(path);
      digest.update(`${relative(root, path)}\0${String(bytes.length)}\0`).update(bytes);
    }
  }
  return digest.digest("hex");
}

/** The Vite plugin that writes into the build what it is made from, read as the build starts, so a
 * source changed while it runs leaves the build stale. */
export function builtFrom(root = "."): Plugin {
  let digest: string;
  return {
    name: "built-from",
    buildStart() {
      digest = digestOf(root);
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: BUILT_FROM, source: `${digest}\n` });
    },
  };
}

/** Throws, naming the command that builds the client, unless `dist` was built from the sources
 * under `root` as they are now. */
export function requireBuilt(dist: string, root = "."): void {
  const stamp = join(dist, BUILT_FROM);
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === digestOf(root)) return;
  const why = existsSync(dist) ? "wasn't built from the sources as they are now" : "isn't built";
  throw new Error(`the client in ${dist} ${why}; run mise run client:build`);
}
