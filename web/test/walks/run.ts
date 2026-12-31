// mise run walks (scripts/walks.sh): random walks of the client in the browser, over the build and
// the fixture API, each held to the rules (rules.ts): over the places (places.ts), of the uploads
// (uploads.ts), and in a chat (chats.ts), by turns. A walk that breaks a rule, throws, or outlasts
// its time prints the rule, how it was broken, the steps, and the command that takes the same
// steps again; what the server answers, and when, comes from the seed too, but in the order that
// the page asks, so a fault of timing may need its walk taken a few times. Thirty walks or more
// end with the steps that none of them took: a few steps are rare, and one that a hundred walks
// never take can no longer find what it presses.
//
//   node test/walks/run.ts [walks] [first seed]
//
// See README.md

import { availableParallelism } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import { launch } from "@standards-lab/web-tooling/browser.js";

import { walkChat } from "./chats.ts";
import { walkPlaces } from "./places.ts";
import { RULES } from "./rules.ts";
import { walkUploads } from "./uploads.ts";
import { Broken, Walk } from "./walk.ts";

const KINDS: [string, (walk: Walk) => Promise<void>][] = [
  ["places", walkPlaces],
  ["uploads", walkUploads],
  ["chat", walkChat],
];
const LASTS_MS = 120_000;
const CORES_A_WALK = 3;
const WALKS = 30;

const whole = (given: string | undefined, otherwise: number): number => {
  const number = given === undefined ? otherwise : Number(given);
  if (Number.isInteger(number) && number >= 0) return number;
  console.error("usage: mise run walks [walks] [first seed], each a whole number");
  process.exit(2);
};
const count = whole(process.argv[2], WALKS);
const first = whole(process.argv[3], Math.floor(Math.random() * 1_000_000));
const started = performance.now();
let next = first;
let broken = 0;
let steps = 0;
const taken = new Map<string, number>();

const tooLong = async (signal: AbortSignal) => {
  await sleep(LASTS_MS, undefined, { signal });
  throw new Error(`it took over ${String(LASTS_MS / 1000)} s`);
};

async function takeWalks(): Promise<void> {
  const browser = await launch();
  while (next < first + count) {
    const seed = next;
    next += 1;
    const [kind, take] = KINDS[seed % KINDS.length];
    const walk = new Walk(browser, seed);
    const ended = new AbortController();
    try {
      await Promise.race([take(walk), tooLong(ended.signal)]);
    } catch (error) {
      broken += 1;
      const why = error instanceof Broken ? RULES[error.fault.rule] : "the walk couldn't go on";
      const how = error instanceof Broken ? error.message : String((error as Error).stack ?? error);
      console.log(
        [
          `walk ${String(seed)}, ${kind}: broken: ${why}`,
          `  ${how}`,
          `  steps: ${walk.steps.join(" > ")}`,
          `  replay: mise run walks 1 ${String(seed)}`,
        ].join("\n"),
      );
    } finally {
      ended.abort();
      steps += walk.steps.length;
      for (const [step, times] of walk.taken) {
        const name = `${kind}, "${step}"`;
        taken.set(name, (taken.get(name) ?? 0) + times);
      }
      await walk.end();
    }
  }
  await browser.close();
}

process.on("unhandledRejection", (error) => {
  const isPageGone = error instanceof Error && "code" in error && error.code === "ECONNRESET";
  if (!isPageGone) throw error;
});
const workers = Math.min(count, Math.max(1, Math.floor(availableParallelism() / CORES_A_WALK)));
console.log(`${String(count)} walks, from seed ${String(first)}`);
await Promise.all(Array.from({ length: workers }, takeWalks));
const seconds = Math.round((performance.now() - started) / 1000);
console.log(
  `${String(count - broken)} held, ${String(broken)} broken, ${String(steps)} steps, in ${String(seconds)} s`,
);
const untaken = [...taken].filter(([, times]) => times === 0).map(([name]) => name);
if (count >= WALKS && untaken.length > 0) console.log(`never taken: ${untaken.join("; ")}`);
process.exit(broken > 0 ? 1 : 0);
