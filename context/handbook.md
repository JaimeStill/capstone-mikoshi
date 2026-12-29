# Handbook

What a team reads before it works alone on Mikoshi's web client. It links what exists and states only
what has no other home. The goal's limits and checkpoints are in its goal brief, under
`## Goal brief` in `context/goals/capstone.data-intelligence.web-alignment.md`.

## The rules

- [STANDARDS.md](../STANDARDS.md), whole for the standards-reviewer; a builder gets the lines quoted.
- For this goal, of the pages it points to in the architecture repository: `comments.md`, and in
  `standards/web-elemental/principles/` `stable-layout.md`, `app-keys.md`, `dialog-focus.md`, and
  `scroll-regions.md`.
- [Interfaces people work in](https://github.com/standards-lab/architecture/blob/main/principles/interfaces.md):
  the rules that held in the native client.

## What must never fail

| Failure | Guarded by | Not guarded yet |
|---|---|---|
| A message a person wrote is lost, or sent twice | `web/test/unit/session-streams.test.ts`; "messages sent while an answer streams show as queued…" in `web/test/browser/chat.test.ts` | A new chat's first message that the service refuses is lost today: `#start` in `web/src/views/chat.ts` sends it and keeps no copy. The service takes a repeated message as a new one, so no client may resend by itself |
| A call is approved that nobody meant to approve | "each agent's calls wait at the end of its thread…" and "a stored session asks only its undecided calls…" in `web/test/browser/chat.test.ts` | A press just after a button appears or moves. A call that waits names its target by id and doesn't say when it lies outside the chat's context |
| Something is deleted that wasn't asked for and shown | `web/test/browser/item-delete.test.ts` | Deleting a chat, which no screen offers yet |
| A secret is shown or committed | `scripts/check/secrets.sh` | Captures: use the fixtures' made-up data alone |

All the browser tests answer from `web/test/browser/support/api.ts`. Only `mise -C web run live` shows that
the real service answers as it does.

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
- **See every screen:** `mise -C web run screenshots -- --page chat --page session`.
- **Before a check in the root:** its `gofmt -l .` also reads the worktrees under `.agent/worktrees/`, so
  another task's unformatted file fails it. Check the default branch in a worktree of its own.
- **A build for the architect:** `mise run client:build`, then
  `go build -o .agent/state/builds/checkpoint-<n> ./cmd/server`. It is started from the root, where its
  configuration files are, with `MIKOSHI_ENV=local`, the stack up, and the gateway's key as
  `mise-tasks/serve` sets it.
- **The local Mikoshi's data needs no protecting:** capstone-data-intelligence's dataset commands, by
  `mise run dataset`, put the testing state back. Its architect said so on 2026-12-29.
- **What takes long:** the whole check, `integration`, and `live`. CI runs the first on each pull request
  and the second on `main` alone, at every push, the goal record's included.
- **Not to be touched:** the service, its migrations, and `sdk/`, unless the goal brief says so; released versions of web-components and
  web-foundation; any Mikoshi other than the one the team started.

## What the architect has decided

Each links to where it was decided; the reasons are there.

- One list of all chats, and one field over it that finds a chat by its name, its context, or what was said
  in it; names and contexts answer first ([D31][p]). It must not promise what a sub-agent said.
- One press on Approve or Deny decides, once its button has stood still for half a second ([D23][p]).
- An item's details open beside its content and are closed until asked for, with two tabs, Metadata and
  Events; a drawer where there is no room, the whole screen on a phone ([D20][p]).
- A question of design is drawn, so that it can be tried, before it is built ([Leading][l]).
- Chats stay until a person deletes them, so "Save session" goes.
- **Refused:** a guard against double clicks on every button; messages that float and leave by a timer; a
  third pane that docks the chat beside a view; searching files as a person types.

## Lessons

- Look for what the architect decided before a brief changes how the app answers a person: a rule that they
  had refused was once ordered again.
- Hold a screen against the app's other screens, not only against its drawing.
- Use each part on the real service as soon as it runs: four parts passed every test and failed within an
  hour of use.
- Name the worktree's full path in every message that wakes a builder: two once worked in one folder.
- Press a shown key in its test. A test that calls what the key does passes while the key is dead.

[p]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/docs/design-principles.md
[l]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/context/leading.md
