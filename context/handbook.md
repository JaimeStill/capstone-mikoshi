# Handbook

What a team reads before it works alone on Mikoshi's web client. It links what exists and states only what has
no other home. The goal's limits and checkpoints are in its goal brief, under `## Goal brief` in
`context/goals/capstone.data-intelligence.web-alignment.md`.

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
| A message a person wrote is lost, or sent twice | `web/test/unit/unsent-messages.test.ts` and `web/test/browser/unsent.test.ts`; `web/test/unit/session-streams.test.ts`; `web/test/browser/typed-texts.test.ts` and `layout-change.test.ts`; "messages sent while an answer streams show as queued…" and "a read that comes before the stopped answer gave its messages back…" in `web/test/browser/chat.test.ts` | The service takes a repeated message as a new one, so no client may resend by itself, and a message that may have arrived can go twice when a person sends it again |
| A call is approved that nobody meant to approve | In `web/test/browser/`, `waiting-calls.test.ts`, `still-buttons.test.ts`, `meanwhile.test.ts`, and `shared-calls.test.ts`, and "each agent's calls wait at the end of its thread…" and "a stored session asks only its undecided calls…" in `chat.test.ts`; in `web/test/unit/`, `standing.test.ts`, `call-places.test.ts`, `kept-choices.test.ts`, and `pending-calls.test.ts`; for the service, `domain/chat/test/interactions_test.go` and `integration/decisions_test.go` | A context renamed or moved elsewhere shows its old path until the page comes back into sight or the chat is opened again. When no answer comes, or one is cut off, the client can say only that a call may have run |
| Something is deleted that wasn't asked for and shown | In `web/test/browser/`, `item-delete.test.ts`, `actions.test.ts` for a context, `chat-head.test.ts` for a chat, and `uploads.test.ts` for a failed upload; in `web/test/unit/`, `context-deletion.test.ts` and `chat-deletion.test.ts` | What changes between the last read and the delete, in a chat or a context, goes unsaid: the service checks only the number of contexts beneath a context |
| A secret is shown or committed | `scripts/check/secrets.sh` | It reads the fnox files and looks for age keys, so a gateway key pasted into any other file passes. Captures: use the fixtures' made-up data alone |

All the browser tests answer from `web/test/browser/support/api.ts`. Only the live tier shows that the real
service answers as it does. It passes with nothing run while `MIKOSHI_URL` is unset, needs a freshly loaded
tree, and stops the shared stack's Bunrei on its way: read
[web/README.md, "The live tier"](../web/README.md#the-live-tier) first.

## The roles

marathon's profiles hold. Beyond them:

- **A builder of a screen** tries it by use before handing back: in both layouts, 390, 768, and 1280 wide, light
  and dark, the keyboard alone, a long name, many rows, and an empty list. They add a new screen to `ADDRESSES`
  in `web/test/browser/walk.test.ts`, with the longest content it must hold, and a part that only one layout
  shows to the table in `web/src/arrangement.ts`; a view never asks for the layout. What the task lets a person
  do in a place, an upload, or a chat becomes a step of the random walks (`web/test/walks/`).
- **The lead** starts no two tasks at once that change the same view, since `web/src/views/chat.ts` holds most
  of the chat. Shared pages, such as `docs/client.md` and the fixture API, are merged by hand.
- **The spec-reviewer** opens the built page in the pinned `chrome-headless-shell`. A read of the diff isn't
  enough for a screen. They run `mise -C web run walks 100` ([web/README.md, "The random
  walks"](../web/README.md#the-random-walks)) rather than write walks of their own.

## How to work here

- **Set up a worktree:** `mise trust && mise -C web trust && mise install`, `mise -C web install && mise -C web
  run install`, and `cp secrets.example.json secrets.json`, which git ignores and a new worktree lacks. The
  service's `go:embed` needs `web/dist/`, so build the client before any Go command.
- **Run it:** `mise run stack:up`, then `mise run serve`, on 8080. The stack's ports are one per machine:
  worktrees share one stack, and `MIKOSHI_SERVER_PORT` gives each service a port of its own.
- **Run a part of the tests:** in `web/`, one step by `mise run check:<step>`, or one file by `node --test
  test/unit/<name>.test.ts`; a browser test also needs `BROWSER_EXECUTABLE=$(mise which
  chrome-headless-shell)` and `mise run build`, and stops at once on a stale build.
- **Before a push that changes what a person sees:** `mise -C web run fonts`, the browser tests in DejaVu and
  in Liberation, about four minutes. The check doesn't run it, and remote checks have failed on text that
  wrapped in another machine's fonts.
- **See every screen:** `mise -C web run screenshots`, or some by `-- --page chat --page session`. The
  `layouts-*` pages show both layouts. Approvals are on `session-agents`, `session-subagent-decisions`,
  and the four `layouts-calls*`.
- **Before a check in the root:** its `gofmt -l .` also reads the worktrees under `.agent/worktrees/`, so
  another task's unformatted file fails it. Check the default branch in a worktree of its own.
- **A build for the architect:** in the checkpoint's worktree, `mise run client:build`, then `go build -o
  <root>/.agent/state/builds/checkpoint-<n> ./cmd/server`, with the root's full path. It is started from the
  root, where its configuration files are, with `MIKOSHI_ENV=local`, the stack up, and the gateway's key as
  `mise-tasks/serve` sets it.
- **The local Mikoshi's data needs no protecting:** the architect said so on 2026-12-29. `mise run dataset --
  tree load` adds the contexts, files and records that are missing, and `-- tree reset` deletes them. With
  ingest on, each file's reading calls the lab's models, so check the gateway first. Before a checkpoint the
  lead adds chats and a failing file. In a worktree, set `CAPSTONE_ROOT` to capstone-data-intelligence's checkout.
- **Real answers and uploads** use the lab's own models, free, one request at a time. When a model is down the
  gateway goes to Azure, which is paid. Before a live run, send one request to each alias it uses (agent,
  vision, audio) at `https://<host>/<alias>/v1`, the alias as its model and the host of `agent.base_url` in
  `config.local.json`, with `AI_GATEWAY_TOKEN` from fnox, and read the headers with `curl -D -`. Don't start if
  any has `x-gateway-overflow: azure`.
- **The live tier** uses a context's actions, its Chat tab, and an item's Events. A task that moves one
  changes `web/test/live/demo.test.ts` with it, and runs it before the checkpoint. It walks a small dataset of
  its own, reset and loaded by its path before each run (`web/README.md`). A reset without the path deletes the
  demo.
- **The drawings** that the architect chose from say how a changed screen looks and behaves. The goal
  record's Decisions link them and give the choices.
- **What takes long:** the whole check, `fonts`, `integration`, and `live`. CI runs the check on each pull
  request and `integration` on `main` alone, at every push, the goal record's included.
- **Not to be touched:** the service, its migrations, and `sdk/`, unless the goal brief says so; the code of
  web-foundation, whose pin may move, and of web-components outside `library`; any Mikoshi other than the
  one the team started.

## What the architect has decided

The reasons are where each links.

- The list of all chats must not promise to find what a sub-agent said ([D31][p]).
- One press on Approve or Deny decides, once its button has stood still for half a second, and with several
  calls waiting the last press sends them all ([A28][q], [D23][p]). `docs/client.md`, "A session's view", says
  how, under "Decisions".
- A question of design is drawn, so that it can be tried, before it is built ([Leading][l]).
- Chats stay until a person deletes them ([A50][q]).
- `places` is a choice beside `standard`, the default ([D15, D32][p]). The chat's page look (D21) isn't wanted
  now.
- **Refused:** a guard against double clicks on every button ([Leading][l]); messages that float and leave by a
  timer ([D24][p]).

## Lessons

- Look for what the architect decided before a brief changes how the app answers a person: a rule that they had
  refused was once ordered again.
- Hold a screen against the app's other screens, not only against its drawing.
- Use each part on the real service as soon as it runs: four parts passed every test and failed within an hour
  of use.
- Name the worktree's full path in every message that wakes a builder: two once worked in one folder.
- Press a shown key in its test. A test that calls what the key does passes while the key is dead.

[p]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/docs/design-principles.md
[q]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/context/questions.md
[l]: https://github.com/JaimeStill/spike-rust-clients/blob/1c754aee/context/leading.md
