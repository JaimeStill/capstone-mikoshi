# Handbook

What a team reads before it works alone on Mikoshi's web client. It links what exists and states only
what has no other home. The goal's limits and checkpoints are in its goal brief, under
`## Goal brief` in `context/goals/capstone.data-intelligence.web-alignment.md`.

## The rules

- [STANDARDS.md](../STANDARDS.md), whole for the standards-reviewer; a builder gets the lines quoted.
- For this goal, of the pages it points to in the architecture repository: `comments.md`, and in
  `standards/web-elemental/principles/` `stable-layout.md`, `app-keys.md`, `dialog-focus.md`,
  `scroll-regions.md`, and `focused-workspaces.md`.
- [Interfaces people work in](https://github.com/standards-lab/architecture/blob/main/principles/interfaces.md):
  the rules that held in the native client.

## What must never fail

| Failure | Guarded by | Not guarded yet |
|---|---|---|
| A message a person wrote is lost, or sent twice | `web/test/unit/session-streams.test.ts`; "messages sent while an answer streams show as queued…" in `web/test/browser/chat.test.ts` | A message that opens an answer and is refused is lost today, in a new chat and in an existing one: `web/src/views/chat.ts` has emptied the composer and keeps no copy. The service takes a repeated message as a new one, so no client may resend by itself |
| A call is approved that nobody meant to approve | "each agent's calls wait at the end of its thread…" and "a stored session asks only its undecided calls…" in `web/test/browser/chat.test.ts`. The first ends in "Send decisions sends them all", which one press replaces: the task on approvals writes its successor before that test goes | A press just after a button appears or moves. A call that waits names its target by id and doesn't say when it lies outside the chat's context |
| Something is deleted that wasn't asked for and shown | `web/test/browser/item-delete.test.ts`, and `actions.test.ts` for a context | Deleting a chat, which no screen offers yet |
| A secret is shown or committed | `scripts/check/secrets.sh` | It reads the fnox files and looks for age keys, so a gateway key pasted into any other file passes. Captures: use the fixtures' made-up data alone |

All the browser tests answer from `web/test/browser/support/api.ts`. Only the live tier shows that
the real service answers as it does. It passes with nothing run while `MIKOSHI_URL` is unset, needs a freshly
loaded tree, and stops the shared stack's Bunrei on its way: read
[web/README.md, "The live tier"](../web/README.md#the-live-tier) first.

## The roles

marathon's profiles hold. Beyond them:

- **A builder of a screen** tries it by use before handing back: 390 and 1280 wide, light and dark, the
  keyboard alone, a long name, many rows, and an empty list.
- **The lead** starts no two tasks at once that change the same view, since `web/src/views/chat.ts` holds
  most of the chat. Shared pages, such as `docs/client.md` and the fixture API, are merged by hand.
- **The spec-reviewer** opens the built page in the pinned `chrome-headless-shell`. A read of the diff
  isn't enough for a screen.

## How to work here

- **Set up a worktree:** `mise trust && mise install`, `mise -C web install && mise -C web run install`, and
  `cp secrets.example.json secrets.json`, which git ignores and a new worktree lacks. The service's
  `go:embed` needs `web/dist/`, so build the client before any Go command.
- **Run it:** `mise run stack:up`, then `mise run serve`, on 8080. The stack's ports are one per machine:
  worktrees share one stack, and `MIKOSHI_SERVER_PORT` gives each service a port of its own.
- **Run a part of the tests:** in `web/`, one step by `mise run check:<step>`, or one file by
  `node --test test/unit/<name>.test.ts`; a browser test also needs `mise run build` and
  `BROWSER_EXECUTABLE=$(mise which chrome-headless-shell)`.
- **See every screen:** `mise -C web run screenshots`, or some by `-- --page chat --page session`. Approvals are
  on `session-agents` and `session-subagent-decisions`.
- **Before a check in the root:** its `gofmt -l .` also reads the worktrees under `.agent/worktrees/`, so
  another task's unformatted file fails it. Check the default branch in a worktree of its own.
- **A build for the architect:** `mise run client:build`, then
  `go build -o .agent/state/builds/checkpoint-<n> ./cmd/server`. It is started from the root, where its
  configuration files are, with `MIKOSHI_ENV=local`, the stack up, and the gateway's key as
  `mise-tasks/serve` sets it.
- **The local Mikoshi's data needs no protecting:** the architect said so on 2026-12-29.
  `mise run dataset -- tree reset`, then `-- tree load`, puts the testing tree back, and leaves the items. In a
  worktree, set `CAPSTONE_ROOT` to capstone-data-intelligence's checkout, and `DATASET_DEFINITION` for `live`.
- **What takes long:** the whole check, `integration`, and `live`. CI runs the first on each pull request
  and the second on `main` alone, at every push, the goal record's included.
- **Not to be touched:** the service, its migrations, and `sdk/`, unless the goal brief
  says so; released versions of web-components and web-foundation; any Mikoshi other than the one the team started.

## What the architect has decided

The reasons are where each links.

- One list of all chats, and one field over it that finds a chat by its name, its context, or what was said
  in it; names and contexts answer first ([D31][p]). It must not promise what a sub-agent said.
- One press on Approve or Deny decides, once its button has stood still for half a second ([D23][p]).
  The service refuses an answer that leaves a waiting call undecided (`docs/chat.md`, "The decisions"), so with
  several waiting each press is kept, and the last one sends them all.
- An item's details open beside its content and are closed until asked for, with two tabs, Metadata and
  Events; a drawer where there is no room, the whole screen on a phone ([D20][p]).
- A question of design is drawn, so that it can be tried, before it is built ([Leading][l]).
- Chats stay until a person deletes them, so "Save session" goes ([A50][q]).
- **Refused:** a guard against double clicks on every button ([Leading][l]); messages that float and leave by a
  timer ([D24][p]).

## Lessons

- Look for what the architect decided before a brief changes how the app answers a person: a rule that they
  had refused was once ordered again.
- Hold a screen against the app's other screens, not only against its drawing.
- Use each part on the real service as soon as it runs: four parts passed every test and failed within an
  hour of use.
- Name the worktree's full path in every message that wakes a builder: two once worked in one folder.
- Press a shown key in its test. A test that calls what the key does passes while the key is dead.

[p]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/docs/design-principles.md
[q]: https://github.com/JaimeStill/spike-rust-clients/blob/main/context/questions.md
[l]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/context/leading.md
