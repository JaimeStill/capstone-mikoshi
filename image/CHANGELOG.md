# Changelog

All notable changes to Mikoshi's service image (`ghcr.io/jaimestill/capstone-mikoshi`) are
documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the image adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Each `image/v*`
tag publishes the image for linux/amd64 only, built from the repository's root `Dockerfile`.

## [Unreleased]

### Before you upgrade

- Stop every earlier version and take a dump: v0.2.0 refuses to start on the migrated schema. The
  first start migrates the database, once for all stored turns, and installs the `pg_trgm`
  extension, for which the service's role must own the database or have `CREATE` on it. The migrator
  also updates the `vector` extension, to pgvector 1.0.0.
- Let every ingest finish before you take the dump. One that is `pending` or `running` in the dump
  stays unfinished when the dump is restored, and can't be retried.
- To go back to v0.2.0, restore that dump, which loses every change made since. Do it within 24 hours:
  after that, by the default `sweep` settings, a file deleted since the dump has lost its stored
  content, though the restored database lists it.
- Allow for the migration in a deployment's probes: the service answers none until it ends. In a
  rehearsal the first start took 0.24 s on a small database and 4.7 s on one with 20,000 turns.
- Take `sweep.sessions` out of the configuration file: the service refuses to start with it.
  `MIKOSHI_SWEEP_SESSIONS_*` is ignored.

### Added

In the client:

- The list of all chats, `/chats`, bound to `t`: every context's chats, the latest active first,
  found by name, by context, and by what was said in them. A press on something said opens the chat
  at that turn.
- Two layouts, chosen in Settings' Layout row and stored per browser: `standard`, the default, and
  `places`. `places` adds a strip of links to Contexts and Chats, at the side in a wide window and at
  the foot in a narrow one, each leading back to where the person last was there. In a wide window it
  shows the list of all chats in the side pane, beside the open chat.
- Rename and Delete for a chat, beside its name.
- Text typed in a chat and not sent is kept until the page is reloaded. A message that wasn't sent,
  or may not have been, is kept in the browser until the service has it or the person discards it: it
  stands over the chat's message field with its reason, Send again, Copy, and Discard, and a notice
  leads to it.
- An item's details, which Details and the key `i` show and hide, beside the content or over it.
  Metadata has what is known of the item, with the paths of its contexts. Events has the steps of its
  latest run, however old, with when it was processed and in how long, or why the run ended early.
- A sound shows as a picture, in one of five looks, over a slider whose track has the shape of the
  whole recording. The look is chosen beside the slider or by the key `v`, and is stored per browser.
  WAV, MP3, FLAC, Ogg, and MP4 have a shape; a sound in any other format shows a flat line and has no
  look to choose.
- An item view's Download, and a line under the item's name that says how far it has been read, with
  See why and Process again when the run ended early.
- A failed upload stands over its context's files, with how much was sent and why it failed, Try
  again, and Leave it out.
- An item or a context that is deleted elsewhere while it is open says so, with a link to the item's
  context or to the root. The address of a context or a chat that doesn't exist says that nothing is
  at it.
- A query context that no file fits shows its filter. Where a search finds nothing, one press clears
  its filters or searches all contexts.
- Settings' Code lines row: a code block wraps its long lines or scrolls.

In the API and the events:

- `GET /api/sessions` reads every context's sessions, which the client calls chats, the latest
  active first, each with its name, its context's path, and `needs_decision`, narrowed by `context`
  and by `q`, words of its name and its contexts'.
- `GET /api/sessions/said` finds the turns in which the words of `q` were said, each with a passage.
  A search past 5 s answers 504.
- A session has a `name`, which its first message gives it, those stored before included, and
  `PUT /api/contexts/{id}/sessions/{session}` changes; `DELETE` there deletes the session with all it
  holds, or answers 409 while an answer runs in it.
- `GET /api/items/{id}/ingest` tells what happened to an item's content, a run for the first
  submission and each retry, with ingest off too.
- A call that waits on a decision has `agent`, the id of the sub-agent that asks or `null` for the
  main agent, in the session read's `pending`, `interaction_required`, and `subagent_paused`. A
  decision can name its call by `id`; `call_id` still works.
- The events `mikoshi.chat.session.created`, `.renamed`, and `.deleted`, and
  `mikoshi.chat.interaction.required`, a session that began to wait on a decision.

In the configuration:

- NATS credentials: `MIKOSHI_NATS_USER` and `MIKOSHI_NATS_PASSWORD`, `MIKOSHI_NATS_TOKEN`, or
  `MIKOSHI_NATS_CREDS_FILE`, and the same under `MIKOSHI_INGEST_NATS_QUEUE_` and
  `MIKOSHI_BUNREI_NATS_`.

### Changed

In the client:

- The key `c` shows and hides the contexts, in place of `t`.
- The header is one row at every width. As room goes, the search becomes a button and the other
  buttons go into a menu; their keys go on working. The app's name leads to the root context.
- New context, Rename, Move, Tool rules, and Delete stand in the context's view, and the side pane
  has the context tree alone, which marks only query contexts.
- Items, a search's matches, citations, answers, tool rules, and notices are rows with a line
  under each, in place of frames. The arrow keys go through a list whose rows open something, and Tab
  stops at it once. An item's row names its type in a word, such as "Word", where it has one, shows
  its date without the time, and marks only an item that isn't wholly read.
- In an item's view the content alone scrolls. Its Stages are now the steps in Events, for records and
  analyses too, and Retry is now Process again.
- One press on Approve or Deny decides a waiting call, once the button has stood still for half a
  second. With several, each press is kept, and the last sends them all; "Send decisions" is gone.
- A call that acts outside the chat's context, or may, has a red frame and a tag that says so, and
  "Always allow" names the rule it adds and where.
- A context's Chat tab lists its own chats by when they were last active, marks those where a decision
  waits, and has its message field under them.
- Deleting a context first counts and shows the contexts beneath it and the chats in all of them.
  Delete can't be pressed until both are counted.
- Upload has the place for files first, and uploads into the context of the view it is opened from.
  Upload and Move offer only the contexts that can be chosen.
- A search's Filters stands beside the view's tabs.
- Code blocks wrap long lines by default, as do an item's text, source, and JSON.
- Help also lists the keys of the lists, trees, menus, and dialogs.

In the API:

- A decision by a `call_id` that two waiting calls share is refused with a 400 that says to decide by
  `id`; it used to decide both. A waiting call whose `call_id` another call in its agent's turn has,
  waiting or already run, can only be denied.
- A JSON command body whose strings, object names included, hold invalid UTF-8 or an unpaired
  surrogate escape such as `\ud800` is refused with a 400 and changes nothing, where it was decoded
  with U+FFFD in their place.
- A counted page past the last, or an empty one, reports its `total`.

In the image:

- It builds the web client on Node.js 26.15.1 and pnpm 12.31.0, and takes go-database v0.14.0,
  go-messaging v0.11.0, go-storage v0.9.0, go-web-sdk v0.22.0, sqlate v0.9.0, docinfer v0.9.0,
  docproc v0.14.1, web-components v0.18.0, and web-foundation v0.6.0. Search still sets
  `hnsw.iterative_scan` to `relaxed_order` in each search transaction.

### Fixed

- The client uploads files when it is opened over plain HTTP from another machine.

### Removed

- The expiry of chats, and the client's Save session: a chat stays until a person deletes it, or its
  context. The API's `saved` is a mark that keeps nothing.

## [v0.2.0] - 2026-12-02

### Added

- `GET /api/events`, a Server-Sent Events relay of Mikoshi's events and its Bunrei jobs' events
  as CloudEvents JSON under a resumable cursor. `item=<id>` narrows the read to one item, and
  `start=end` starts it at the end.
- The Signals view, `/signals`, bound to `f`: one job's latency waterfall, a pressure row, and an
  Events dialog.
- An item view's Stages: Uploaded, Queued, Processing (with attempt and replica), Batches
  committed, and Ingested or Failed.
- Ingest retry: `POST /api/items/{id}/ingest/retry` restarts a `failed`, `cancelled`, or
  `incomplete` ingest and emits `mikoshi.content.ingest.retried`; the item view shows Retry on an
  ended ingest.
- Item delete from the item view.
- The Tool rules dialog, over `GET /api/tools`, lists, adds, and removes a context's tool rules.
- The tags `0.2.0`, `0.2`, and `latest`.

### Changed

- An upload's completion types its content, so a file uploaded with no type or as
  `application/octet-stream` is stored with its detected media type.

### Fixed

- A follow of a long Bunrei job resumes from its cursor when its deliveries run out, instead of
  ending the ingest `failed`.
- An ingest whose Bunrei job stream was recreated ends `failed` with a reason naming the stream,
  and Mikoshi keeps running when its own event stream is recreated, where before it exited.
- A cancelled agent wait ends with its context's error, and a message queued to a sub-agent before
  its first call joins that call.

## [v0.1.0] - 2026-12-01

### Added

- The service image, self-contained: Mikoshi's server with the web client's build embedded in it,
  and the base `config.json`, on Debian 13's (trixie's) slim image, running as the non-root user
  `mikoshi`, uid and gid 10001, and listening on port 8080. It bakes in no overlay or secrets
  file; a deployment configures it through `MIKOSHI_*` environment variables.
- The tags `0.1.0`, `0.1`, and `latest`.

[Unreleased]: https://github.com/JaimeStill/capstone-mikoshi/compare/image/v0.2.0...HEAD
[v0.2.0]: https://github.com/JaimeStill/capstone-mikoshi/releases/tag/image/v0.2.0
[v0.1.0]: https://github.com/JaimeStill/capstone-mikoshi/releases/tag/image/v0.1.0
