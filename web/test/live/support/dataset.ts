// The dataset the live tier walks: by default its own definition, dataset/dataset.json beside
// support/, whose files are in dataset/files/ under their names. DATASET_DEFINITION names another
// definition, in the format of capstone-data-intelligence's dataset tool, and DATASET_CACHE the
// cache its files come from, each under its SHA-256, by default .cache beside that definition.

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
  contexts: { name: string }[];
  files: DatasetFile[];
  records?: { id: string }[];
  live_steps?: LiveStep[];
}

const OWN = fileURLToPath(new URL("../dataset/dataset.json", import.meta.url));

/** The definition's path: DATASET_DEFINITION, or the live tier's own dataset/dataset.json. */
export const definitionPath = (env: NodeJS.ProcessEnv = process.env): string =>
  env.DATASET_DEFINITION || OWN;

/** The path of `file`'s content: under its SHA-256 in the cache DATASET_CACHE names, or in .cache
 * beside the definition DATASET_DEFINITION names; with neither set, under its name in files/
 * beside the live tier's own definition. */
export function contentPath(
  file: Pick<DatasetFile, "name" | "sha256">,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const beside = dirname(definitionPath(env));
  if (env.DATASET_CACHE) return join(env.DATASET_CACHE, file.sha256);
  if (env.DATASET_DEFINITION) return join(beside, ".cache", file.sha256);
  return join(beside, "files", file.name);
}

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

/** The path of the deepest context that covers every one of `paths`, or "" when only the root
 * does. */
export function covering(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  return paths.reduce((common, path) => {
    const names = path.split("/");
    const shared = common.split("/");
    const end = shared.findIndex((name, n) => name !== names[n]);
    return (end < 0 ? shared : shared.slice(0, end)).join("/");
  });
}
