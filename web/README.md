# mikoshi

A web client on the standards-lab stack, written by webappgen into a Go web service, which embeds
its build and serves it with go-web-sdk's `NewClient`. It takes each of the stack's layers,
web-foundation, web-icons, web-components, and web-app-sdk, by its exact release tag. It takes
`lit` at the release web-components pins, and pins its toolchain with [mise](https://mise.jdx.dev).

## Tasks

```sh
mise install       # the pinned tools; reads the network
mise run install   # the pins and node_modules, from pnpm-lock.yaml; reads the network
mise run check     # lint, types, the unit tier, the build, its size, and the browser tier
mise run build     # build the app into dist/, which the service embeds
mise run fonts     # the browser tier in DejaVu and in Liberation; before a push that changes a screen
mise run walks     # random walks of the client: mise run walks [walks] [first seed]
mise run screenshots  # capture each route's page into screenshots/, after the build
mise run live      # the demo walk against a running Mikoshi at MIKOSHI_URL; skips when it is unset
mise run currency  # report every tool, package, and layer pin behind its latest; reads the network
```

Only `install` and `currency` read the network. No other task installs a missing tool; each names
`mise run install` when one is missing. The check, a file task in [`mise-tasks/`](mise-tasks/), runs
the step scripts in `scripts/check/` in turn and stops at the first that fails. Its size step is a
report, with no budget. The check needs no Go: its browser tier serves the build behind the shell
`NewClient` renders, and answers `/api/` from fixtures. An agent (`MISE_ENV=agent`) also has a
`check:<step>` task for each step script in `scripts/check/`.

No browser test runs on a stale build. The build writes a digest of its sources' contents into
`dist/.vite/built-from.txt` (`scripts/built-from.ts`), and `test/browser/support/build.ts`, which
every browser test loads, holds it to the sources as they are. A file run alone with `node --test`
stops at once too, naming `mise run client:build`, the service's task that builds the client. The
tasks that run browser tests build first.

Text wraps elsewhere in another machine's fonts, and a layout that holds here can fail there. Run
`mise run fonts` before a push that changes what a person sees. It runs the browser tier in DejaVu
and in Liberation side by side ([`scripts/fonts.ts`](scripts/fonts.ts)), names the set each failure
is in, and stops before any test when a set isn't installed. `mise run install` installs DejaVu at
its pin, and Liberation is this system's own. It takes about four minutes on 22 cores, so the check
doesn't run it. `mise run fonts -- test/browser/<name>.test.ts` runs one file.

The fixture API, `test/browser/support/api.ts`, fakes the routes the views read and
write, over a small context tree in the dataset's names. Each answer has the
service's JSON shape, and each refusal is the service's problem document. A view that reads another
route adds it there, with its fixtures.

- **Contexts.** The children read pages two contexts at a time, so the root's three children take
  two pages. A context's delete takes its sessions and those beneath it. A server's `counting` option
  comes before the reads that a delete counts by and the delete itself, to hold it, refuse it, or
  change the tree first. Its `filing` option comes before every route, to hold, refuse, or drop a
  request.
- **Items.** The covered-items read pages a handful of items, three a page by default: files of a
  few media types, a record, and analyses, in every ingest state. Each item has small content of
  its own, which sets its size and SHA-256: a short Opus recording for the audio
  (`test/browser/support/ghost-tape.ogg`), an empty zip for the Word document, a one-page PDF, and
  text for the Markdown and JSON. The item read adds an analysis's origin, and the content read
  answers the bytes under the headers the service's content route writes. The analyses cover the
  origin's kinds: a saved answer, an extraction, and two bound analyses of one sub-agent, the
  second continuing the first, one approved by a person and one allowed by a rule.
- **Uploads.** The fixture implements enough of go-web-sdk's draft-16 resumable upload handler
  for web-app-sdk's uploader: a creation, a HEAD of the offset, appends at it, a cancel, and a
  completion. The completion checks the whole file against the creation's Repr-Digest, fails a
  different file with the handler's 400, answers 200 with the file item of the same SHA-256 and
  name when one exists, and otherwise creates a file item in no context. A reference places an
  item in an explicit context and refuses a query context with 409, and its read answers 204 when
  the item is placed in the context and 404 when it is not.
- **Sessions.** The fixture serves the chat routes over stored sessions and scripted answers:
  - **Reads.** The read of every context's sessions pages four at a time by cursor, the latest active
    first, narrowed by `context` and `q`, each with its path and whether a decision waits. The search
    of what was said answers the turns that hold each word of `q`, the latest first, with a passage,
    and refuses words of one character with 400. A server's `listing` and `saying` options hold or
    refuse either, and its `chats` option adds sessions. The sessions read of one context pages two
    at a time, newest first, by cursor. `share/psyops`'s three take two pages: two empty sessions,
    then the named session the saved answer's origin names. Its turns hold the person's messages, a
    `search` and a `history` call with their outputs, and the answer, which cites `h1` and `h2`,
    passages of the two tapes, as the saved answer's origin does. The stored session in
    `share/intelligence` waits on a main-agent `history` call, and its read also lists a paused
    sub-agent's search, already decided and waiting for a slot. A create answers 201 with a new
    session, and a session's read answers it with its turns.
  - **Answers.** A message answers 200 with a `text/event-stream` of a scripted answer: the
    person's message, text deltas, a sub-agent's tagged text, a `history` call and its result, two
    `turn_committed`, the second citing `h3` and `h4`, occurrences of the two tapes in
    `share/psyops`, and `done`. The fixture commits each turn to the session, with its citations,
    as it streams. The message `Fail this answer.` streams a little text and then an `error`.
  - **Trouble in sending.** A server's `sending` says what goes wrong with a session's create or a
    message: it is held, refused in place of the route's own answer, or dropped with no answer,
    before or after it is stored.
  - **The queue.** An answer takes the session's queued messages ahead of its own. While an answer
    holds the session, a message is queued: it answers 202 with the queued message, and the
    session's read lists it in `queued`. The answer announces the interrupting messages with
    `message_started` ahead of its second model call; once it settles, each other message starts a
    short run of its own on the same stream. A client that disconnects ends the answer, and the
    messages it took that no committed turn holds go back to the head of the queue, as they do when
    the answer fails.
  - **Decisions.** The message `Survey the tapes and the signals.` streams an answer that stops for
    decisions. Its `start_subagent` call starts the sub-agent Tape survey (`call-x`), which pauses
    at an `extract` call, `call-x/call-y`; the main agent's own `start_subagent` call, `call-z`,
    waits too. `interaction_required` lists the two, each with the `agent` that asks, and the
    session's read lists them in `pending`, with the sub-agent in `children`. The decisions route
    takes one decision for each undecided call, named by `id`, by `call_id`, or by both. It refuses
    anything else with 400, as it does an approval of a call that shares its `call_id` within its
    agent's turn, and answers 409 when nothing is pending or an answer holds the session. A
    server's `deciding` option holds, refuses, or drops a request that decides, and its `resuming`
    option ends or holds a resumed answer before the decisions are kept, or has it stop for further
    calls. A message sent while calls wait is queued with 202. The route streams a resumed answer: a
    `tool_result` for each main-agent call, a denial's carrying its note, `turn_committed` of call
    0, each paused sub-agent resumed and finished, its start call's result, closing text, and
    `done`. An `always` approval adds an allow rule, keyed by `target` for `start_subagent`, at the
    session's context, or at the sub-agent's target for a sub-agent's call; the context's rules
    read (`GET /api/contexts/{id}/rules`) lists it. The rules on the session's context's path
    decide `call-z` as the service decides a call: a matching deny on any context of the path wins;
    otherwise the nearest context with a matching rule decides, preferring a rule on the target to
    one on the whole tool and, at equal specificity, ask to allow; with no matching rule, it asks,
    its tool's default. An allowed `call-z` starts and finishes the sub-agent Signal survey, and a
    denied one's `tool_result` carries the service's error output; either way only `call-x/call-y`
    waits.
  - **Rules and tools.** The rules read lists a context's own rules, in the order added, and, as
    `inherited`, its ancestors', nearest first. The rule POST (`POST /api/contexts/{id}/rules`)
    adds a rule to the context and answers 201 with the rule and its `Location`. It answers the
    service's 400, its detail naming the rule, for a tool the tools read doesn't list, an effect
    other than `allow`, `deny`, or `ask`, values without an argument, an argument other than its
    tool's permission key, or an argument with no values. The rule DELETE
    (`DELETE /api/contexts/{id}/rules/{rule}`) removes the rule and answers 204, or 404 for a rule
    the context doesn't hold, so a case makes a remove refuse by deleting the rule first. The
    tools read (`GET /api/tools`) answers the service's nine tools, each with its default and, for
    `start_subagent`, its permission key. A server's `contexts` option adds contexts to the tree,
    and its `rules` option gives contexts rules from the start. `DEEP_FIXTURE` adds a deep branch
    under `tour` whose `vlf-channel-shift` has thirty rules and four ancestors with rules, its
    targets a context whose path runs past 120 characters and an id no context has.
  - **Sub-agents.** The message `Have a sub-agent brief the ghost tapes.`, sent to the session in
    `share`, starts a sub-agent over `share/psyops`, named `psyops-brief.md` as the bound analyses'
    sub-agent is, and streams its tagged events: a `search` call, its result, and its first
    `turn_committed`. Once the case releases the answer, the stream goes on with the messages sent
    `to` the sub-agent, each announced with `message_started` carrying `agent`; its brief, citing
    `h1`, the first tape's transcript; its second `turn_committed`; and `subagent_finished` with the
    brief analysis's `item_id`, the answer then held until the case's `resultHold` settles, when
    given. The main agent's turn that follows holds the sub-agent's result as the session read gives
    it, a `subagent_result` item with the brief's content. The fixture commits each turn to the
    sub-agent's transcript, which the child read (`GET .../sessions/{session}/children/{child}`)
    answers, with 404 for no child of the session. A message's `to` must name a child of the
    session, else 404. A message queued while the sub-agent runs goes to it, and a message to an
    ended sub-agent goes to the main agent after `message_redirected`. The 202 and the session's
    read leave `to` out.
  - **Results.** `share/intelligence`'s reported session holds the results its turns took as the
    session read gives them: a finished sub-agent's `subagent_result` with the brief analysis's
    `item_id` and its content, a failed one's with its error, and a message redirected from the
    ended sub-agent, the person's Markdown over two lines with `to` naming it.
  - **Renaming and deleting.** A session's `PUT` with `{name}` gives it another name, on one line,
    200 with the session, and refuses a blank one and one of more than 200 characters with 400. Its
    `DELETE` removes it, 204, and refuses with 409 a session an answer holds. Both answer 404 for a
    session the context doesn't hold. The `meeting` option comes before a session's read, its
    rename, and its delete, to hold it, refuse it, or change the session first.
  - **Saving.** Saving a turn's answer
    (`POST .../sessions/{session}/analyses`, `{seq, name}`) answers 201 with a new analysis item
    and its `Location`, `/api/items/{id}`, which the item read answers. The item holds the turn's
    assistant text as `text/markdown; charset=utf-8`, named `name` or `answer-<seq>.md`, placed in
    the session's explicit context, with a saved answer's origin like the stored saved answer's.
    The route refuses a `seq` below 1 or a turn with no answer text with 400, and an unknown
    context, session, or turn with 404.
- **Search.** A context's search answers a handful of texts holding "ghost" across share's
  branches, each a hit when it holds every word of `q`, its occurrences only in the items the
  context covers that the filters select (`eq`, `ne`, `in`, `like`, the comparisons, `null`, and
  `notnull` over `type`, `kind`, `route`, `duration`, and `created_at`, and `source`). A server
  may answer every search lexical-only with a reason (`lexicalOnly`), or the searches of the
  contexts it names (`lexicalIn`, a reason by context id). A blank `q` and an unknown field are
  refused with the search's 400.
- **Events.** The events read, `GET /api/events`, is a fake of the event relay
  (`test/browser/support/relay.ts`) that streams, as server-sent events, one log of Mikoshi's and
  Bunrei's job events, each event's cursor its place in the log. A read starts at the oldest
  event, after the last with `start=end`, or after a `Last-Event-ID`. It refuses with the relay's
  400 a `start` other than `end`, an `item` that isn't one UUID, and a cursor the log never gave
  out, and with 404 an item no route holds. With `item`, a read carries only that item's events,
  its content's, and its jobs'. The log starts with a job begun before any read. Each
  read that opens at the end with no run going appends a scripted run, an event every 30ms: a job
  queued and never started, the earlier job ending, and an item's ingest whose first attempt is
  cut short, as by a killed replica, and whose second, on another replica, completes. An upload
  that creates a file item appends the item's creation to the log, then its job's run. The first
  read of an item that `INGESTING` names plays its ingesting run: the Word document's completes
  and the Markdown notes' fails. The item's reads then show its ingest's state as the run moves
  it. A server's `busyRelay` option appends thirty-eight more jobs after the scripted run, the
  last named past 120 characters and retried six times, so the log holds over two hundred events;
  its `longIngest` option gives the ingesting runs replicas named past 180 characters, three
  attempts, and a failure's reason past 300 characters.
- **Retry and delete.** The ingest retry, `POST /api/items/{id}/ingest/retry`, answers 202 with the
  retry's data for an item whose ingest is `failed`, `cancelled`, or `incomplete`, and the relay
  plays the item's retry run: a `mikoshi.content.ingest.retried`, then a job of its own that ends as
  the server's `retryOutcome` option says, `completed` by default, the item's reads showing its
  state as the run moves it. With the `retryFollows` option, the run follows the item's job again
  instead, playing no `queued` or `started`. It refuses any other state with a 409 that carries the
  service's detail but no `state` member, and an unknown item with 404. A server's `retryHold`
  option, a promise, holds each retry before it answers, so a case can see that Process again can't
  be pressed twice, and its `retryConflict` option names items whose retry the route refuses with
  the 409 whatever their state, as though their ingest had moved on. The item DELETE, `DELETE
  /api/items/{id}`, removes the item and its references and answers 204, or 404 for an item the
  server doesn't hold, so a case can delete an item elsewhere by that route. A server's `hearing`
  option gives each events read a signal, whose abort ends the read and refuses later ones, so a
  case can take the relay away. A server's `items` option adds items to the fixture's: `LONG_NAMED`,
  a file in no context named past 120 characters whose ingest failed, and `WIDELY_PLACED`, a file
  placed in each of the tree's five explicit contexts below the root, its ingest completed.
  `LONG_ITEM_FIXTURE` adds `LONG_ITEM`, a file named by 200 characters, in 25 contexts, one five
  deep, its ingest failed for a reason of 2,000 characters.
- **Isolation.** Each server holds its own copy of the tree, the items, the uploads, the
  sessions, and the rules, so one test's changes never reach another's. A server may delay each
  append so a case can reload mid-upload, and hold each scripted answer after its opening text
  until the case releases it, so a case can navigate mid-answer.

The client has no dev server or preview of its own: the service serves it. In the service's root,
`mise run serve` builds the client, then runs the service. `mise run dev` runs air, which on each
change to the client's sources or the service's Go builds the client (`mise -C web run build`),
then the service, and restarts it.

## The random walks

`mise run walks [walks] [first seed]` takes random walks of the client, 30 from a random seed by
default, over the build and the browser tier's fixture API ([`test/walks/`](test/walks/)). They find
what no one thought to write a test for. A third go from place to place and change what they meet
(`places.ts`), a third upload files (`uploads.ts`), and a third talk and decide in a chat whose calls
wait (`chats.ts`), while the server is late, refuses, and cuts requests off. `rules.ts` states the
five rules that they hold the client to, and each walk's header says how it finds one broken.

A walk that breaks a rule, can't go on, or takes over two minutes prints the rule, how it was broken,
its steps, and its replay, `mise run walks 1 <seed>`. A seed fixes the choices of the person and of
the server, but not the browser's timing, so a rare fault may need a few replays. First tell a fault
of the client from one of the walk. Thirty walks or more also name the steps that none of them took:
one that a hundred walks never take can no longer find what it presses. A hundred walks take about
two and a half minutes on 22 cores. The check doesn't run them: run them after a change to how the
client reads, sends, or decides, and turn each fault they find into a test of its own.

## Screenshots

`mise run screenshots` builds the client, then runs web-tooling's `web-screenshots` bin over the
capture description, [`scripts/screenshots.config.ts`](scripts/screenshots.config.ts). The bin
captures each route's page at 390px and at 1280px, text at 100%, light and dark, at the six profiles
of web-foundation's `--all`: zen with regular space and mono type (the default), github, catppuccin,
everforest, compact, and sans. The `layouts-*` pages are captured at 768px too. The browser tier's
shell server, `test/browser/support/build.ts`, serves the pages and the fixture API, so a run needs
no Go, service, or stack. Each capture waits until the page's context paths show, the side pane's
context tree has finished reading and expanded down to the selected context, a context view's list
has read its first page, an item view has read its content and labelled its origin's links, a search
view shows its matches, named, and a chat view has read its sessions or its session, its citations
naming their items and its agent select its targets. The captures go to `screenshots/`, which git
ignores. The check never runs the screenshots.

A capture is of the full page, or, where marked *viewport*, of the viewport at each width. The pages
beyond `root` and `context` are:

- **Search.** `search` is `share/psyops`'s search for "ghost" under a filter on the items' creation.
  It adds `-filters` (*viewport*), the Filters dialog open, and `-lexical`, `share`'s search for
  "ghost", which the fixture answers lexical-only through `lexicalIn`.
- **The lists of chats.** `chat` is `share/psyops`'s Chat tab. `chats` is the list of all chats, one
  named by 200 characters and one in a context five deep among them. `chats-said` is that list
  narrowed to `share` and to "tapes", with what was said beneath the names.
- **A chat.** `session` is `share/psyops`'s named session: its turns, tool calls, citations, and the
  answer to save. It adds `-citations`, `-answers`, `-rename`, and `-delete` (*viewport*), each with
  that dialog open. `session-unsent` (*viewport*) is a session with two messages that weren't sent
  over its composer, the first a long one, which the fixture refuses through `sending`.
- **Sub-agents and decisions.** `session-agents` is `share/intelligence`'s session waiting on
  decisions, its agent select naming the paused sub-agents and the main agent's call at the end of
  its thread. `session-subagent-decisions` is the same session showing a paused sub-agent's thread
  and its call, and `notices` (*viewport*) the same session with the notices
  popover open. `session-results` is
  `share/intelligence`'s reported session: a finished sub-agent's result with its analysis, a failed
  one's with its error, and a message redirected from the ended one.
- **The layouts** (*viewport*), each page in `standard` and in `places`, at 390, 768, and 1280px:
  `layouts-context`, a context five deep; `layouts-search`; `layouts-item`; `layouts-item-failed`,
  the view of `LONG_ITEM`, and `layouts-item-metadata` and `layouts-item-events`, its details open
  on each tab; `layouts-chats`, the list of all chats; `layouts-settings`; and, with two long
  messages that weren't sent over a long draft, `layouts-new-chat` and `layouts-chat`, a chat named
  by 200 characters. Four pages show waiting calls, in a chat five deep whose name is as long:
  `layouts-calls`, three calls, the first a long one that acts outside; `layouts-calls-last`, the
  last call, whose press sends all the choices; `layouts-calls-pair`, two calls that share a
  `call_id`; and `layouts-calls-gone`, those two decided elsewhere. `layouts-upload` and
  `layouts-help` have that dialog open. The rest are the places of `test/browser/support/places.ts`:
  `layouts-long`, a context six deep named by 200 characters, with a hundred files and an upload
  that waits for its file; `layouts-empty`; `layouts-unfit`, a query context that nothing fits;
  `layouts-unread`, whose files can't be read; `layouts-missing`, a context that isn't there; and
  `layouts-unfound`, a search that finds nothing.
- **Items.** `item` is an audio file's item view in `share/psyops`, and `analysis` a bound analysis's
  there. `delete` (*viewport*) is the item view of `LONG_NAMED`, its name wrapping over its
  actions, and its `-dialog` the Delete dialog open; `delete-placed` (*viewport*) is `WIDELY_PLACED`'s
  Delete dialog, saying five contexts lose it.
- **An item's steps** (*viewport*), the details open on Events. `stages` is the Word document in
  `share`, completed on attempt 3, its replicas named past 180 characters. `stages-failed` is the
  Markdown notes in `share/intelligence`, failed, the reason past 300 characters. `retry` is
  `LONG_NAMED`'s item view, Process again shown. `stages-retried` is the Markdown notes after a
  retry that failed too.
- **Tool rules** (*viewport*). `rules` is `vlf-channel-shift`'s Tool rules dialog over
  `DEEP_FIXTURE`, and its `-target` the same dialog adding a `start_subagent` rule, a target picked.
- **Signals** (*viewport*). `signals` is the signal-flow view over the busy relay: forty jobs in its
  select, the latest named past 120 characters and retried many times. Its `-events` has the Events
  dialog open, holding over two hundred events.

The screenshot server turns on the fixture options these need: `busyRelay`, `longIngest`,
`retryOutcome`, `items`, `chats`, `sending`, `lexicalIn`, `contexts`, `rules`, `filing`,
`DEEP_FIXTURE`, `LONG_ITEM_FIXTURE`, and `PLACES_FIXTURE`.

Arguments after `--` pass to the bin, so a review runs one set of settings at a time:

- A facet flag, `--palette`, `--space`, or `--type`, captures that one profile in place of `--all`.
- `--scheme` captures one scheme.
- `--page`, repeatable, captures the pages named.
- `--output` and `--dir` replace the output.
- `--help` lists the flags, the pages, and the facets' names.

```sh
mise run screenshots -- --help                     # the flags, the pages, and the facets
mise run screenshots -- --palette catppuccin       # one palette, light and dark
mise run screenshots -- --scheme dark              # every profile, dark only
mise run screenshots -- --page root                # one page, every profile
mise run screenshots -- --type sans --scheme light --page root
```

## The live tier

`mise run live` runs the demo walk, [`test/live/demo.test.ts`](test/live/demo.test.ts), in the
pinned chrome-headless-shell against the client a running Mikoshi serves, at the address
`MIKOSHI_URL` names, or `http://localhost:8080` when it is set but empty. It skips when
`MIKOSHI_URL` is unset, which the unit tier proves, and the check never runs it. The browser
reaches only the loopback, so the Mikoshi must run on this host.

It walks a small dataset of its own, [`test/live/dataset/`](test/live/dataset/), in the format of
capstone-data-intelligence's dataset tool, which loads and resets it:

- The definition is `dataset.json`, and its files are in `files/`. Its top-level context and
  its files have names that start with `mikoshi-live`, so a reset with it deletes nothing of the demo
  dataset, which the unit tier proves.
- `DATASET_DEFINITION` names another definition. Its files then come from its cache, as
  `dataset source fetch` fills it: `.cache` beside it, unless `DATASET_CACHE` names another. Its live
  files must share a context below the root. The walk interrupts only an upload whose file id is
  `mikoshi-live-signal-log`.

Over the tree `dataset tree load` leaves, it:

1. Performs the definition's live steps in the dialogs of a context's view, each opened by its
   action's accessible name: creates `mikoshi-live/signals/channel-shift`, renames
   `mikoshi-live/reports` to `bulletins`, and moves `mikoshi-live/planning/harbor-exercise` under
   `mikoshi-live`.
2. Uploads each live file from the header's Upload dialog, opened on the view of its context, at the
   path the context has after the steps, so the harbor order goes to `mikoshi-live/harbor-exercise`,
   and checks the context covers an item with the file's SHA-256 and name: a new one, or the one an
   earlier run created, which the upload's completion names. A script the DevTools Protocol adds to
   each new document rewrites `#app-config` once the document is parsed, before the app's modules
   run, to set an `uploadChunkSize` of 8 KiB, below the signal log's 32,318 bytes; the service's
   configuration is unchanged. The protocol's request interception holds the signal log's third
   append while the page reloads, so the server has the first two. The dialog, opened again, lists
   the upload as waiting for its file, and picking the same file again finishes it.
3. Presses Enter in the composer of `mikoshi-live`'s chat sessions view, `mikoshi-live` being the
   context covering both uploads, to send a short message that creates a session and opens its view.
   There the answer streams to its `done`: the composer is no longer busy, and the view shows no
   status and no problem. Then Enter in the session view's composer sends the question about the
   uploads, and its answer streams to its `done` the same way. The model writes the answer's words,
   so the walk checks its structure: at least one answer turn offered to save, and each citation,
   when the answer cites any, an item `mikoshi-live` covers, linked under it. An answer cites only
   chunks ingest committed, so the citation check runs only against a Mikoshi with ingest on, its
   `bunrei` block naming a `base_url` ([Ingest](../docs/ingest.md#configuration)). The walk then
   saves the last answer turn from the Answers dialog as the analysis `live-answer.md`, follows the
   link to its item view, and checks its origin: a saved answer, its context, session, and turn.
4. Deletes an item from its item view. The Upload dialog on `mikoshi-live`'s view uploads a Markdown
   file the walk writes, named for the run. Its item view's Delete opens the `item-delete`
   dialog, which names the file and says a context loses it, and its red Delete lands on
   `mikoshi-live`'s view, whose list no longer holds the item. `mikoshi-live` no longer covers it,
   and its read answers 404.
5. Kills Bunrei mid-job and watches the ingest recover. On `mikoshi-live`'s view, F opens the
   signal-flow view, and the header's Upload dialog uploads a Markdown file the walk writes, its
   text new on each run so its ingest submits a job of its own, long enough that the job still runs
   when the kill lands. A second page opens the file's item view and, by I, its Events; once they
   show Processing active at attempt 1, the walk runs `docker compose kill bunrei`, then `docker
   compose start bunrei`, with the service's `compose.yml`, which names the compose project
   ([`test/live/support/stack.ts`](test/live/support/stack.ts)). Bunrei redelivers the job after
   its `ack_wait`, so Processing re-enters at attempt 2 and the ingest ends Ingested. The
   signal-flow view, open throughout, then lists `attempt 2 of <file> on <replica>` among the
   retries, and the job's waterfall has a bar in its upload, queue, batch commit, and relay to
   browser lanes, and in docproc or docinfer. The step needs docker on this host and the service's
   development stack, `mise run stack:up`, its Bunrei running. It skips when Mikoshi's `/readyz`
   lists no `ingest submitter` (ingest is off), when docker compose can't be reached, or when the
   stack's Bunrei isn't running.
6. Cancels a job and retries its ingest. From the signal-flow view, as in step 5, the Upload dialog
   uploads another long Markdown file the walk writes, and the view's Job select names its job by
   the file. The item view opens, and I its Events; once they show Processing active, the walk
   cancels the job through Bunrei's CancelJob, `POST /api/jobs/{id}/cancel`, at the address `docker
   compose port bunrei 8080` gives ([`test/live/support/stack.ts`](test/live/support/stack.ts)).
   The line under the name says that the reading was stopped, Processing and Ingested fail, and
   Process again shows. Pressing it moves the item to `pending` or `running` with no problem shown,
   the steps restart, and Mikoshi resubmits the content under `mikoshi/<profile>/<sha256>/1`
   ([Ingest](../docs/ingest.md#retry)): the job ends Ingested, the line says that Mikoshi has read
   all of the file, and the button hides. It skips as step 5 does.

A run needs a freshly loaded tree. When a step has already run, the walk refuses to start and
names what is already there. To run it:

```sh
mise run stack:up                    # in the service's root: PostgreSQL, SeaweedFS, NATS, and Bunrei
mise run serve                       # in the service's root, with AI_GATEWAY_TOKEN from fnox
definition=$PWD/web/test/live/dataset/dataset.json    # in the service's root
mise run dataset -- tree reset "$definition"          # before every run but the first
mise run dataset -- tree load "$definition"
MIKOSHI_URL=http://localhost:8080 mise -C web run live
```

`mise run dataset` runs capstone-data-intelligence's dataset command in its checkout beside this
repository, against the Mikoshi `mise run serve` starts
([Staging the demo dataset](../docs/stack.md#staging-the-demo-dataset)). The command runs in that
checkout, so the definition's path is absolute; without it, the reset deletes the demo dataset.
Every file of the definition is live, so the load uploads none and needs no cache. The reset deletes
the uploaded live files with the contexts. The saved analysis and the files the walk writes stay in
the service, in no context.

## Config

The service writes the app's config, `{"apiBase": "<URL>"}`, into the shell as its `#app-config`
element, a `<script type="application/json">`: the API the app calls, a URL or a path resolved
against the page's base. The app reads it once, at start. The service takes it from the
`clientAPIBase` constant in its `internal/app/client.go`, which webappgen wrote from `--api-base`
as `/api/`. The config may also set `uploadChunkSize`, a positive integer: the most bytes one
append of an upload carries. Without it, an append carries as much as the server's
`max_append_size` allows.

## Deploy

Build the client, then the service: `mise run build` writes the app to `dist/`, and the service's
build embeds it through the Go package beside this README, which exports `Dist`, `Entry`, and
`RenderBlocking` for `NewClient`. The binary carries the client, so a deployment ships it alone.
The Go package compiles only once `dist/` is built; `dist/` is never committed.

## How it's built

- `NewClient` renders the shell from the build's manifest, `dist/.vite/manifest.json`, with an empty
  `<body>`. `src/page.ts` draws the foundation's application page into it before the browser first
  paints. Its header's buttons act through invoker commands (`commandfor` and `command`): Upload,
  Help, and Settings open their dialogs, and Contexts shows and hides the side pane. Notices opens
  the notices popover by `popovertarget`, and the entry navigates to the signal-flow view when
  Signals is pressed. Their `data-keys`, and the search field's, bind C, U, N, F, ?, S, and /
  through the foundation's `keys.js`. T, which no header button shows, is bound the same way and
  opens the list of all chats. `src/header-fit.ts` gives the header the form its row has room for,
  by what the page measures, and `src/help.ts` lists the keys in Help. Each glyph is the markup of
  web-icons' module for its icon, as no build fills a page the service renders.
- The page's notices are a `Notices` service (`src/sdk/notices.ts`), a keyed set of `{key, text,
  href}` that announces each notice newly set, which the unit tier tests. `src/notices.ts` keeps one
  for the page and binds it to the header's Notices button, its count, the popover's rows, and the
  page's one polite live region, which says each new notice.
- The page is the header, a strip of links to the two areas, the side pane, and the main pane, held
  to the viewport ([Client](../docs/client.md#the-layout) says how they scroll and collapse).
  `src/arrangement.ts` is the table of where each stands in each layout, `src/arrangement.css`
  applies it, and `src/layout.ts` stores the layout chosen. `src/areas.ts` decides where the strip's
  links lead. The side pane is web-components' `sl-drawer`; `src/side-pane.ts` answers the Contexts
  button's custom invoker command `--toggle`. The collapsed state is a stored choice over
  `localStorage` (`src/sdk/stored-choice.ts`), which the page module applies before first paint. The
  layout and the look of a sound are each a `HeldChoice` (`src/held-choice.ts`), a stored choice
  that the browser's other tabs follow. The drawer's module loads with the entry, so `src/app.css`
  hides the drawer until it is defined. The main pane is `<main>`, where the router mounts each
  view.
- A context's views open with one head, `src/views/context-head.ts`: its path of names, such as
  `share/psyops`, a tab row linking its context and chat views (`src/views/context-tabs.ts`), and
  the view's actions in the bar that chats and items have (`src/views/action-bar.ts`). The paths
  come from `GET /api/contexts/{id}/path` through the contexts service, `src/domains/contexts.ts`,
  over web-app-sdk's client, which `src/api.ts` makes from the config's `apiBase`. The page's one
  instance is in `src/page-contexts.ts`, with the paths the page has met, and which contexts are
  gone. The path shows in `sl-context-path`, a lit element in `src/components`: "root" for the root
  context, and the id for a context whose path can't be read. Each name is an inline block, so a
  line breaks the path after a `/`, and a name only when it alone outgrows the line, after a hyphen
  if it can.
- The rows of every list are web-components' row, whose sheet the page links, and the keys of those
  that open something are `RowKeys` (`src/components/row-keys.ts`), given the element or the open
  shadow root that holds them. What stands in place of rows has one set of classes, `.list-*`, in
  `src/app.css`.
- The one placeholder left, in a session's Citations dialog, names the planned task that fills it and
  the elements that task uses (`src/placeholder.ts`).
- The side pane's context tree ([Client](../docs/client.md#the-context-tree)) is
  `sl-context-tree` (`src/components/context-tree.ts`), a lit element that follows the WAI-ARIA
  tree pattern and fetches nothing: it takes nodes and the selected id, and sends `expand`,
  `collapse`, `select`, and `more` events carrying a node's id. Its rows and keys are pure logic
  in `src/components/tree-rows.ts`, which the unit tier tests. The app's `ContextTreeModel`
  (`src/context-tree.ts`) holds the contexts read so far and reads a context's children a page at
  a time through the contexts service's `children`. The entry starts the tree with the root
  expanded, navigates to a context's view on `select`, and on each selection expands the tree
  down to the selected context and marks it.
- The actions on a context ([Client](../docs/client.md#the-context-actions)),
  `src/context-actions.ts`, act on the context whose view holds the button through the contexts
  service's create, rename, move, and delete, each in a dialog that `src/page.ts` draws; what
  changed is told through `src/context-changes.ts`. What Delete counts, and whether a press deletes,
  is `ContextDeletion` in `src/context-deletion.ts`, which the unit tier tests. New context writes a
  query context's filter in `sl-filter-editor` (`src/components/filter-editor.ts`), whose fields,
  each field's operators and values, and the conditions it refuses before sending are pure logic in
  `src/components/filter-conditions.ts`; `src/filter-dialog.ts` shows it once it is made. Move picks
  the new parent in a second `sl-context-tree`, over a `ContextTreeModel` that leaves out what can't
  be chosen.
- Tool rules opens the Tool rules dialog ([Client](../docs/client.md#the-tool-rules-dialog)),
  `src/rules-dialog.ts`. Each time it opens and after each Remove, the dialog reads the tools and
  the context's rules through the rules service, `src/domains/rules.ts`, and the paths of the
  contexts the rules' keys name through the contexts service. Remove deletes its rule through the
  rules service. The dialog lists the rules in `sl-tool-rules` (`src/components/tool-rules.ts`), a
  lit element that fetches nothing; the inherited rules' grouping by ancestor, the contexts the
  rules name, and a rule's words are pure logic in `src/components/rule-lists.ts`, which the unit
  tier tests.
- A context's view ([Client](../docs/client.md#the-context-view)) reads its items through the items
  service, `src/domains/items.ts`, whose words for a row, its type, place, and mark, are pure
  functions the unit tier tests. It draws the rows itself (`src/views/file-rows.ts`), the failed
  uploads' over the files', in web-components' `sl-pagination`.
- The Upload dialog ([Client](../docs/client.md#the-upload-dialog)), `src/upload-dialog.ts`, picks
  its target context in an `sl-context-tree` of its own. Its `sl-upload-dropzone` hands each file to
  the page's one `Uploads` (`src/uploads.ts`, made in `src/page-uploads.ts`), which sends it with
  web-app-sdk's `./upload.js` uploader and places the file item it creates through the items
  service's `place`. `UploadQueue` (`src/sdk/upload-queue.ts`) keeps each unfinished upload in
  `sessionStorage`. The dropzone has no waiting state, so an upload waiting for its file shows in
  the dropzone's failed state with a message. A file whose item is already placed in the target
  shows as done, and the dialog's status line says so.
- The header's search field (`src/header-search.ts`) hands each query to the entry, which
  searches the selected context in the search view
  ([Client](../docs/client.md#the-search-view)), `src/views/search.ts`. The view reads the
  context's search through the search service, `src/domains/search.ts`, whose matches,
  snippets, filter summary, and refused filters are pure logic the unit tier tests, and shows the
  matches in web-components' `sl-search-results`. Its Filters dialog edits the filters in
  `sl-filter-editor`, whose time fields convert between local time and UTC in
  `src/components/local-time.ts`, which the unit tier tests.
- An item's view ([Client](../docs/client.md#the-item-view)), `src/views/item.ts`, reads the item
  through the items service's `find` and its content through the service's `content`, and shows
  them in web-components' `sl-artifact-viewer`. `src/sound-look.ts` stores the look a sound shows
  in. Its details, `src/views/item-details.ts`, show what is known of the item, and the steps of its
  latest run in web-components' `sl-stage-timeline`. The steps come from the service's record of the
  run and an `EventFeed` of the relay's item read, by pure logic in `src/domains/stages.ts`, which
  the unit tier tests. An analysis's view also shows its origin in `sl-analysis-origin`
  (`src/components/analysis-origin.ts`), a lit element that fetches nothing: it takes the origin,
  the labels for its ids, and how to link them. Its schema is a block with web-foundation's
  `.code-lines` class, which reads the Settings dialog's Code lines choice from `:host`: the element
  mirrors the root's `data-code-lines` onto itself while connected, through the `CodeLines`
  controller in `src/components/code-lines.ts`, a copy of web-components' own, which Mikoshi drops
  once these components move to web-components. The origin's kind, inferred from the fields only
  that kind keeps, and the words a chunk key and a span show as are pure logic in
  `src/components/origin-fields.ts`, which the unit tier tests.
- The chat views ([Client](../docs/client.md#the-chat-views)), `src/views/chat.ts`, read a
  context's sessions and a session's turns through the chat service, `src/domains/chat.ts`, and
  show the turns in web-components' `sl-chat-thread` with an `sl-composer`. Their own elements, in
  `src/components/`, are lit elements that fetch nothing; the view reads and sends for them.
  - **The lists.** The page's one list of all chats (`src/all-chats.ts`), which stands in the side
    pane or in its view (`src/views/chats.ts`), and a context's Chat tab show their sessions in
    `sl-chat-list` (`src/components/chat-list.ts`). It draws into the page's own tree, so the row's
    sheet styles its rows. The sessions are read through the sessions service,
    `src/domains/sessions.ts`, by a `ChatFinder`, and what was said beside them by a `ChatSearch`
    (`src/sdk/chat-finder.ts`). When each looks, and which answer shows, is logic the unit tier
    tests with a clock and a service of its own.
  - **Layout and keys.** A chat view is a `.fixed-rows` column the main pane's height (`.chat-view`
    in `src/app.css`): its rows in a frame (`.chat-over`), the messages that weren't sent, and the
    composer. A session's rows (`.session-work`) are the heading (`src/views/action-bar.ts`), the
    toolbar, the thread (`.session-thread`), the status bar, and the queued strip. The agent's
    decisions sit in the thread's `after` slot, and the thread follows its own end. The citations
    and the answers to save open in dialogs from the heading. `sl-composer` binds no key, so the
    views bind Enter, Shift+Enter, Ctrl+Enter (⌘+Enter on macOS), and Escape on it
    (`bindComposerKeys` in `src/views/chat.ts`), passing over a key an input method composes.
  - **Answers.** A message's answer streams through `src/answers.ts`, which keeps one
    `SessionStreams` (`src/sdk/session-streams.ts`) for the page, so an answer goes on while
    another view shows. `SessionStreams` folds each of the stream's events into the answer's items
    and its citations with `applyEvent` (`src/sdk/answer.ts`), pure logic the unit tier tests, and
    exposes `abort` for a session's running answer.
  - **Messages that weren't sent.** `src/unsent.ts` keeps one `UnsentMessages`
    (`src/sdk/unsent-messages.ts`) for the page, which takes its storage, its locks
    (`src/sdk/page-locks.ts`), its clock, and the chat service as arguments, so the unit tier tests a
    message's whole fate without a browser. `src/answers.ts` sends every message through it, and
    `sl-unsent-messages` (`src/components/unsent-messages.ts`) shows those that stand.
  - **Citations.** A session's view links each `[hN]` its answers cite to the cited item's view
    by rewriting the text before `sl-chat-thread` renders it (`linkedItems` in
    `src/domains/chat.ts`, which the unit tier tests). It lists the citations in `sl-citations`
    (`src/components/citations.ts`), which takes the citations, the items' names, and how to link
    them, in a `<dialog>` the heading's Citations button opens.
  - **Decisions.** When an answer stops for decisions, or the session's read lists calls with no
    `decision`, the view asks for them in `sl-waiting-calls` (`src/components/waiting-calls.ts`),
    slotted after the thread's items, inside its frame, the agent shown's calls alone. The element
    fetches nothing and holds no choice: the view gives it the calls, where each acts, the choices,
    and how sending them went, and takes its `choose`, one call's choice, and its `decide`, every
    decision that the last press sends.
    - Whose call each is, what a press does, and what the line over the buttons says are pure logic
      in `src/components/pending-calls.ts`; where a call acts, and which rule "Always allow" adds,
      in `src/components/call-places.ts`. The unit tier tests both.
    - `StillButtons` (`src/components/still-buttons.ts`), a Lit controller, lets no press reach a
      button until it has stood for half a second. `Standing` (`src/components/standing.ts`) decides
      when it has, and the unit tier tests it in random orders of moves, frames, and presses.
    - `KeptChoices` (`src/sdk/kept-choices.ts`), which the unit tier tests, holds each session's
      choices by the call's `id`, and how sending them went. `src/answers.ts` keeps one for the page
      and sends the decisions (`sendDecisions`) through `SessionStreams.resume`, which starts the
      resumed answer only once its stream opens.
    - `src/answers.ts` also sets a session's decision notice among the page's notices when its answer
      stops for decisions or its view's read finds calls undecided, and clears it once none wait;
      `decisionNotice` (`src/domains/chat.ts`, which the unit tier tests) makes its text and its link.
  - **Sub-agents.** The view names the main agent and each sub-agent in a native `<select>`,
    `.session-agents`, labelled "Agent" at the toolbar's start, changing its options in place so the
    choice and focus stay; `agentOption` (`src/domains/chat.ts`, which the unit tier tests) writes
    each option's text, the sub-agent's name, target, and status, and the decision-waiting mark, and
    `hasEnded` says whether a status has ended. `applyEvent` folds each sub-agent's tagged
    events into a thread of its own and its status, and its end adds its result to the main
    thread; `shownItems` (`src/domains/chat.ts`, which the unit tier tests) turns each result into
    the thread's result line, its analysis linked under its target. The view reads an ended
    sub-agent's transcript through the chat service's `child`, and sends the composer's text to
    the agent shown, a sub-agent's id as `to`. It keeps the agent shown in the `agent` query
    parameter through `src/route-query.ts`, to which `src/main.ts` hands the router's `query`.
  - **Saving.** `applyEvent` also marks where each main-agent turn ends as it commits, numbering on
    from the turns the answer started from; `turnMarks` (`src/domains/chat.ts`) marks a read's
    turns, and `savableAnswers` takes each marked turn's answer text, both pure logic the unit tier
    tests. The view lists those answers in `sl-answer-saves` (`src/components/answer-saves.ts`),
    in a `<dialog>` the heading's Answers button opens. The element takes the answers and the
    analyses saved from them, previews each as plain text through `plainText`
    (`src/components/plain-text.ts`, pure logic the unit tier tests), and fires `save` with a turn
    and the name given. The view saves the answer through the chat service's `saveAnswer`.
  - **Renaming and deleting.** The page's `chat-rename` and `chat-delete` dialogs (`src/page.ts`)
    answer the heading's Rename and Delete through `src/chat-actions.ts`. What Delete shows, and
    whether a press deletes, is `ChatDeletion` in `src/chat-deletion.ts`, which the unit tier tests.
- The signal-flow view ([Client](../docs/client.md#the-signal-flow-view)), `src/views/signals.ts`,
  reads the relay from its end through web-app-sdk's `sseSequence`, kept in an `EventFeed`
  (`src/sdk/event-feed.ts`), a stateful service that holds each event a read delivers with the
  moment it arrived, which the unit tier tests. The view's jobs, each job's lanes, and the
  pressure are pure logic in `src/domains/signals.ts`, which the unit tier tests. It draws the
  lanes in `sl-waterfall` (`src/components/waterfall.ts`), a lit element that fetches nothing: it
  takes an origin and lanes of spans and marks, each with its label and summary. Its axis, its
  ticks, and the lanes' validation and placing are pure logic in
  `src/components/waterfall-axis.ts`, which the unit tier tests. The Events dialog lists the events
  read in web-components' `sl-event-log`.
- `vite.config.ts` builds three inputs, `src/main.ts`, the entry, and `src/theme.ts` and
  `src/page.ts`, which the Go package's `RenderBlocking` names, so the shell loads them, in that
  order, render-blocking, ahead of the entry: the stored theme is on the root and the page drawn
  before first paint. Its base is relative, `./`, so the build resolves against the shell's
  `<base href>` under any mount, and it has no `index.html` or public directory.
  `rolldownOptions.output.strictExecutionOrder` keeps each module's body in source order across
  chunks: without it, the chunk the Settings dialog shares applies the stored theme before the
  theme chunk registers the profiles it names.
- The components adopt their sheets through CSS module scripts,
  `import sheet from "./x.css" with { type: "css" }`, which Vite doesn't support:
  vite-plugin-standard-css-modules rewrites each such import in the layers' modules to a
  constructed `CSSStyleSheet`, and a plain `import "./x.css"` stays CSS Vite bundles. The plugin
  also rewrites the app's own `src/components/`, whose `sl-filter-editor` and `sl-analysis-origin`
  adopt the foundation's sheets. The plugin parses with `rolldown/utils`, which it doesn't
  declare, so `package.json` declares rolldown at the version Vite resolves.
- The build targets es2024 for `src/main.ts`'s top-level await, which every browser the router
  needs supports.
- `mise run currency` holds typescript to typescript-eslint's peer range and rolldown to vite's
  dependency range, so the build runs on the rolldown that vite is tested with. It holds lit to
  the release the installed web-components depends on, so the app's elements run on the same lit
  as web-components' elements.
- `pnpm-workspace.yaml`'s `minimumReleaseAge: 0` turns off pnpm's day-long wait on a new release,
  so a frozen install of a lockfile pinning a release under a day old doesn't fail. The layers,
  `github:` dependencies at the top level, need no setting: pnpm guards only a git dependency
  below the top level.
- `tsconfig.json` names the foundation's ambient `*.css` declaration, so the app's stylesheet
  imports resolve, and skips library checks, as the ESLint plugins' declarations name types they
  don't install.
- Prettier formats the code, the JSON, and the CSS alone; its default run would also rewrite the
  Markdown, the YAML, and `pnpm-lock.yaml`.
- The lint requires a description on every ESLint and TypeScript directive.
- `src/` has three source layers, and eslint-plugin-boundaries holds their imports to one direction.
  `src/components/` holds elements bound for web-components, among them the context tree, the filter
  editor, the chat's elements, and the latency waterfall, `sl-waterfall`, and imports only itself,
  lit, marked, web-foundation, and web-icons. `src/sdk/` holds stateful client services bound for
  web-app-sdk, among them the stored queue of unfinished uploads, the stored choice, the page's chat
  answers, the texts typed and not sent, the unsent messages and their locks, the finder of chats,
  the page's notices, and the views' event feeds (`event-feed.ts`), and imports only itself. The
  app, the rest of `src/`, among it the domains in `src/domains/`, from `contexts.ts` and `items.ts`
  to `signals.ts` and `stages.ts`, imports itself, both layers, and the dependencies `package.json`
  declares. A view never asks which layout it is in: of the app, only the page module and the entry
  import `arrangement.ts`, `arrangement.css`, and `layout.ts`. The `layers` table and the `layouts`
  list in `eslint.config.js` define the rules, and `test/unit/layers.test.ts` proves them by linting
  a tree of allowed and forbidden imports.
- Chrome for Testing publishes no checksums: a chrome-headless-shell bump takes each platform's
  sha256 and size from its download by hand. mise caches downloads by checksum, so a bump that
  keeps the old sha256 installs the old build; the browser tier refuses a binary whose version
  isn't the pin.
