// Mikoshi's development stack as the live tier drives it: the compose project its root's
// compose.yml names, as `mise run stack:up` starts it, run through the host's docker compose with
// that file, so the project and the Bunrei service come from the file and never from a container's
// name; and whether a running Mikoshi has ingest on, by the ingest checks its /readyz lists.

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Mikoshi's root, which holds compose.yml. */
export const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** The development stack's Bunrei service, as compose/bunrei.yml defines it. */
export const BUNREI = "bunrei";

const INGEST_CHECK = "ingest submitter";

async function compose(...args: string[]): Promise<string> {
  const { stdout } = await run(
    "docker",
    ["compose", "--project-directory", ROOT, "-f", `${ROOT}compose.yml`, ...args],
    { timeout: 120_000 },
  );
  return stdout;
}

/** Why the Mikoshi at `url` takes no ingest, or undefined when its /readyz lists the ingest
 * submitter. */
export async function ingestOff(url: string): Promise<string | undefined> {
  const response = await fetch(`${url}/readyz`);
  const { checks = [] } = (await response.json()) as { checks?: { name: string }[] };
  if (checks.some((check) => check.name === INGEST_CHECK)) return undefined;
  return `ingest is off in the Mikoshi at ${url}: its /readyz lists no ${INGEST_CHECK}`;
}

/** Why the development stack's Bunrei can't be killed, or undefined when it can: docker compose
 * unreachable, compose.yml's project defining no Bunrei service, or the service not running. */
export async function bunreiUnready(): Promise<string | undefined> {
  try {
    const { name, services }: { name: string; services: Record<string, unknown> } = JSON.parse(
      await compose("config", "--format", "json"),
    );
    if (!(BUNREI in services)) return `compose project ${name} defines no ${BUNREI} service`;
    const running = (await compose("ps", "--status", "running", "--services")).split("\n");
    if (!running.includes(BUNREI)) {
      return `compose project ${name}'s ${BUNREI} isn't running: run mise run stack:up`;
    }
    return undefined;
  } catch (error) {
    const { stderr, message } = error as { stderr?: string; message: string };
    return `docker compose isn't reachable: ${stderr?.trim() || message.split("\n")[0]}`;
  }
}

/** Kills the development stack's Bunrei, as a crash does, then starts it again. */
export async function killBunrei(): Promise<void> {
  await compose("kill", BUNREI);
  await compose("start", BUNREI);
}
