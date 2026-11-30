// The demo dataset as the live tier reads it: capstone-data-intelligence's definition, at the path
// DATASET_DEFINITION names, by default dataset/dataset.json in that repository's checkout beside
// this one, and its file cache, at the path DATASET_CACHE names, by default .cache beside the
// definition, which holds each file under its SHA-256, as `dataset source fetch` fills it.

import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

/** One of the definition's live steps: a context created, renamed, or moved under a new parent,
 * each named by its path of names. */
export type LiveStep =
  | { op: "create"; path: string }
  | { op: "rename"; path: string; name: string }
  | { op: "move"; path: string; parent: string };

/** One of the definition's files: its id, its name, the paths of the contexts it is placed in,
 * whether the presenter uploads it live, and its SHA-256. */
export interface DatasetFile {
  id: string;
  name: string;
  contexts: string[];
  live?: boolean;
  sha256: string;
}

/** The parts of the definition the live tier reads. */
export interface Dataset {
  files: DatasetFile[];
  live_steps: LiveStep[];
}

/** The definition's path: DATASET_DEFINITION, or dataset/dataset.json in the
 * capstone-data-intelligence checkout beside this repository's. */
export const definitionPath = (env: NodeJS.ProcessEnv = process.env): string =>
  env.DATASET_DEFINITION ||
  fileURLToPath(
    new URL("../../../../../capstone-data-intelligence/dataset/dataset.json", import.meta.url),
  );

/** The file cache's path: DATASET_CACHE, or .cache beside the definition. */
export const cachePath = (env: NodeJS.ProcessEnv = process.env): string =>
  env.DATASET_CACHE || join(dirname(definitionPath(env)), ".cache");

/** Reads the definition at `path`. */
export const readDataset = (path: string): Dataset => JSON.parse(readFileSync(path, "utf8"));

/** The path a context at `path` has once `steps` have run: a rename or a move of the context or
 * of one of its ancestors carries it along; a create changes no existing path. */
export function afterSteps(path: string, steps: readonly LiveStep[]): string {
  return steps.reduce((current, step) => {
    if (step.op === "create") return current;
    if (current !== step.path && !current.startsWith(`${step.path}/`)) return current;
    const rest = current.slice(step.path.length);
    const parent = step.op === "rename" ? posix.dirname(step.path) : step.parent;
    const name = step.op === "rename" ? step.name : posix.basename(step.path);
    return `${parent === "." ? "" : `${parent}/`}${name}${rest}`;
  }, path);
}
