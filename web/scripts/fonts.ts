// scripts/fonts.sh: the browser tier once in DejaVu and once in Liberation, side by side: two font
// sets a machine may draw the client in where this one has another. Each run has a fontconfig of
// its own, in TMPDIR, which knows its set's faces alone and resolves each generic family to one of
// them, and any other to its sans; a set that isn't installed fails before any test runs. Each runs
// as many files at a time as half this machine's cores allow. It prints each set's counts and time,
// and each line about a failure after the name of the set that it is in.
//
//   node scripts/fonts.ts [test file...]
//
// See README.md

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";

interface FontSet {
  name: string;
  sans: string;
  mono: string;
  dir: string | undefined;
  faces: string[];
  install: string;
}

const SHARE = Math.max(1, Math.floor(availableParallelism() / 2) - 1);

const run = (command: string, args: string[], env = process.env) =>
  execFileSync(command, args, { env, encoding: "utf8" });

const installedWith = (family: string): string | undefined => {
  const [file] = run("fc-list", ["-f", "%{file}\n", family]).split("\n");
  return file ? dirname(file) : undefined;
};

const SETS: FontSet[] = [
  {
    name: "DejaVu",
    sans: "DejaVu Sans",
    mono: "DejaVu Sans Mono",
    dir: process.env.DEJAVU_FONTS && join(process.env.DEJAVU_FONTS, "ttf"),
    faces: [
      "DejaVuSans.ttf",
      "DejaVuSans-Bold.ttf",
      "DejaVuSansMono.ttf",
      "DejaVuSansMono-Bold.ttf",
    ],
    install: "run mise run install",
  },
  {
    name: "Liberation",
    sans: "Liberation Sans",
    mono: "Liberation Mono",
    dir: installedWith("Liberation Mono"),
    faces: ["LiberationSans-*.ttf", "LiberationMono-*.ttf"],
    install: "install this system's Liberation fonts (ttf-liberation, or fonts-liberation)",
  },
];

function configure(set: FontSet, scratch: string): string {
  const missing = new Error(`the ${set.name} fonts aren't installed; ${set.install}`);
  if (!set.dir || !existsSync(set.dir)) throw missing;
  const config = join(scratch, `${set.name}.conf`);
  const generics = Object.entries({
    "sans-serif": set.sans,
    "system-ui": set.sans,
    sans: set.sans,
    monospace: set.mono,
  });
  const aliases = generics.map(
    ([generic, family]) =>
      `<alias binding="same"><family>${generic}</family>` +
      `<prefer><family>${family}</family></prefer></alias>`,
  );
  const accepted = set.faces.map((face) => `<glob>${join(set.dir ?? "", face)}</glob>`);
  writeFileSync(
    config,
    `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
<dir>${set.dir}</dir>
<cachedir>${join(scratch, `${set.name}-cache`)}</cachedir>
<selectfont>
<acceptfont>${accepted.join("")}</acceptfont>
<rejectfont><glob>${set.dir}/*</glob></rejectfont>
</selectfont>
${aliases.join("\n")}
<match><edit name="family" mode="append_last"><string>${set.sans}</string></edit></match>
</fontconfig>
`,
  );
  for (const [generic, family] of generics) {
    const env = { ...process.env, FONTCONFIG_FILE: config };
    const pattern = generic.replaceAll("-", "\\-");
    if (run("fc-match", ["-f", "%{family[0]}", pattern], env) !== family) throw missing;
  }
  return config;
}

async function testIn(set: FontSet, config: string, files: string[]): Promise<boolean> {
  const started = performance.now();
  const child = spawn(
    process.execPath,
    ["--test", "--test-reporter=spec", `--test-concurrency=${String(SHARE)}`, ...files],
    {
      env: { ...process.env, FONTCONFIG_FILE: config },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  const code = await new Promise((resolve) => child.once("close", resolve));
  const count = (what: string) => /\d+/.exec(output.split(`\nℹ ${what} `)[1] ?? "")?.[0] ?? "no";
  const seconds = Math.round((performance.now() - started) / 1000);
  const lines = [`${count("pass")} passed, ${count("fail")} failed, in ${String(seconds)} s`];
  if (code !== 0) lines.push(...(output.split("✖ failing tests:\n")[1] ?? output).split("\n"));
  console.log(lines.map((line) => `${set.name}: ${line}`).join("\n"));
  return code === 0;
}

const scratch = mkdtempSync(join(tmpdir(), "fonts-"));
try {
  const files = process.argv.length > 2 ? process.argv.slice(2) : ["test/browser/*.test.ts"];
  const configs = SETS.map((set) => configure(set, scratch));
  const passed = await Promise.all(SETS.map((set, at) => testIn(set, configs[at], files)));
  if (passed.includes(false)) process.exitCode = 1;
} catch (error) {
  console.error(`fonts: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
