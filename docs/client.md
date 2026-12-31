# Client

The client is the browser app in [`web/`](../web/README.md), which the service embeds and serves at
`/`. This page is for a developer new to it and for the person who runs it. It says what the client
promises, how its parts fit together, which decisions would surprise a reader, and where its limits
come from. It doesn't describe each control: the app's Help lists the keys, and the comment at the
top of each module says what that module does. The client's [README](../web/README.md) says how it is
built, served, and checked.

The app and this page say "chat" and "file" for what the API calls a session and an item. A file is
therefore an uploaded file, a record, or an analysis.

## What must never fail

The client is built around four promises. The [handbook](../context/handbook.md#what-must-never-fail)
names the tests that guard them and what no test guards.

- **No message is lost or sent twice.** The browser stores a copy of each message before it goes,
  and only a person's press sends one again ([Messages that weren't
  sent](#messages-that-werent-sent)).
- **No call is approved that nobody meant to approve.** An approval counts only on a button that has stood still for
  half a second, and a call says where it acts ([Decisions](#decisions)).
- **Nothing is deleted that the person wasn't shown.** Each delete opens a dialog that names what
  goes. The dialogs for a context and a chat read it again after the press, and ask again when it has
  changed ([The context actions](#the-context-actions), [A session's view](#a-sessions-view)).
- **What is on the screen is what the address names**, so nothing pressed acts on another context or
  chat than the one shown ([What stands on the screen](#what-stands-on-the-screen)).

One more rule holds everywhere: nothing in sight moves as data arrives. That is why the client holds
room for what comes late, keeps old rows until new ones are read, and draws some parts only once
their first read ends.

## How the parts fit

The code has three layers, and the lint lets imports go one way only
([README](../web/README.md#how-its-built)):

- **Elements** (`web/src/components`) draw what they are given and send events. They fetch nothing
  and bind none of the app's keys, so they can move to web-components.
- **Client services** (`web/src/sdk`) hold state that outlasts a view, such as running answers and
  unsent messages. They take their storage, clock, and service as arguments, so they can be tested
  without a browser and can move to web-app-sdk.
- **The app** (the rest of `web/src`) holds the page, the views, the dialogs, and `domains/`, which
  calls the API.

The page lives until it is reloaded, and a view lives only while its address shows. What must outlast
a view therefore belongs to the page: running answers, uploads, typed text, unsent messages, chosen
decisions, notices, and the list of all chats. Leaving a view never stops an answer or an upload.

What is kept, and for how long:

| Kept | Where | Until |
|------|-------|-------|
| Theme, layout, the look of a sound, and whether the side pane is collapsed | `localStorage` | The person changes it |
| A message that the service isn't known to have | `localStorage` | The service has it, or the person discards it |
| An unfinished upload, without its bytes | `sessionStorage` | It is placed, left out, or cancelled, or the tab closes |
| Typed text, chosen decisions, running answers, and where the person last was | Memory | The page is reloaded |

A browser that refuses storage breaks nothing: what would be stored lasts as long as the page.

## The layout

The page has a header, a strip of links to its two areas (Contexts and Chats), a side pane, and a
main pane, which holds the view that the address names.

The app fills the window, and neither the page nor the main pane scrolls. Each view is a column of
fixed rows around the regions that scroll, so its actions stay in sight. In a very low window a list
keeps a few lines, and the view scrolls instead. A dialog is a fixed header, a body that scrolls, and
a fixed row of actions. It opens with the focus on the first control that edits or chooses, or else
on its heading, never on Close.

The header stays one row at every width. As room goes, it drops the key hints, then turns the search
field into a button, then moves actions into a menu
([`web/src/header-fit.ts`](../web/src/header-fit.ts)). It decides by measuring, not by breakpoints,
so it holds in any font and at any text size. The keys work in every form.

At 48rem and wider the side pane is docked, and the Contexts button collapses it. Below 48rem it is a
modal drawer.

**Notices** belong to the page, not to a view, so one set under one view is there under the next. A
chat has a notice while a decision waits in it, and so has each message that wasn't sent. One polite
live region announces each new notice once.

**Lists** share one row and one set of keys: a list whose rows open something is one stop of Tab, and
the arrows go through it ([`web/src/components/row-keys.ts`](../web/src/components/row-keys.ts)).
Where rows would stand, a list says that it is being read, or that it is empty or has failed and
what to do next.

### The two layouts

A person chooses `standard`, the default, or `places` in Settings, in the row Layout, the last of
`sl-settings`' rows ([`web/src/layout.ts`](../web/src/layout.ts)).
[`web/src/arrangement.ts`](../web/src/arrangement.ts) is the table of where each part stands in each.
They differ in how a person reaches the chats:

- In `standard`, each context has a Context tab and a Chat tab, and there is no strip.
- In `places`, the strip leads to the two areas, and at 48rem and wider the list of all chats takes
  the tree's place in the side pane while a chat is open. A context has no tabs.

A view never asks which layout it is in. It draws all its parts, and one sheet,
[`web/src/arrangement.css`](../web/src/arrangement.css), places or hides them. A change of layout or
of width therefore draws nothing anew: a running answer, typed text, chosen decisions, the scroll
position, and the focus all stay. The one part that is moved rather than styled is the list of all
chats, since the page has only one.

### What stands on the screen

The address is the only source of the selected context
([`web/src/main.ts`](../web/src/main.ts), which also holds the route table). The tree changes the
selection by navigating, and nothing else sets it. `/chats` and `/signals` span every context, so
they leave the last selection as it was.

As a navigation commits, the old view goes at once, before the next can be drawn. A view under a
context opens with the context's path, so it is drawn once the path is known: at once for a context
the page has met, and otherwise after one read. The pane is empty until then. After a second the view
is drawn with the context's id in place of the path.

A dialog can stay open over Back. It acts on the context whose view opened it, and names that
context.

Contexts and files are addressed by id, never by name: the service answers an address whose last
segment has an extension as an asset, not as the app.

**What someone else changes** shows at the next read, not at once: when a dialog opens on the
context, or when the page comes back into sight. A context or a file found to be deleted keeps its
address, and its view says that it is gone. The person isn't sent elsewhere, and text they typed
stays.

## The context tree

The tree ([`web/src/context-tree.ts`](../web/src/context-tree.ts)) reads a context's children when it
is expanded, a page at a time. On a deep link it reads down to the selected context first, and shows
once that is done, or after a second.

A context that is created, renamed, or moved here takes its place by name among the children read so
far. When its name sorts past them, it isn't shown until a later page is read.

The tree is the client's own element, because a dialog that picks a context needs the same tree over
other nodes, and because of the conflicts named under [Rejected alternatives](#rejected-alternatives).

## The context actions

A context's view can create a context, rename it, move it, edit its tool rules, and delete it
([`web/src/context-actions.ts`](../web/src/context-actions.ts)). An action that can't be used stays
in place and says why. Each dialog reads the context's path as it opens, so it names the context as
it is now.

**Delete** takes the contexts beneath, and the chats and tool rules in all of them. It leaves the
files, which belong to no single context. The dialog counts the contexts and the chats before it can
be pressed, and counts the chats again after the press
([`web/src/context-deletion.ts`](../web/src/context-deletion.ts)). When a number, the name, or the
place has changed, nothing is deleted. The dialog then asks again, and its button waits half a
second, so that a double click can't answer a question the person hasn't seen.

The service itself checks only the number of contexts. A chat begun between the second count and the
delete goes unsaid.

## The Tool rules dialog

The dialog ([`web/src/rules-dialog.ts`](../web/src/rules-dialog.ts)) lists the context's own [tool
rules](chat.md#tool-rules) and, read-only, those it inherits. Three things in it may surprise:

- A rule applies to a whole tool, except for `start_subagent`, whose rule names one target context.
  The dialog offers only this, though the API takes rules on other arguments.
- Remove acts at once, with no question.
- A change decides the agent's next call, even in an answer that is running.

## The context view

The view ([`web/src/views/context.ts`](../web/src/views/context.ts)) lists every file the context
covers, those in the contexts beneath it included ([Items](items.md#reads-references-and-covered-items)).
A file from beneath says where it is placed. A file says how far it has been read only while it isn't
wholly read.

A context's failed uploads stand over its files, on the first page. When one arrives, it moves no row
that the person is pointing at, has focused, or has scrolled to. If it is out of sight, a button
leads to it. This is why a failed upload doesn't always show at once.

## The Upload dialog

The dialog ([`web/src/upload-dialog.ts`](../web/src/upload-dialog.ts)) uploads into the context of
the view it is opened from, or into the root from a query context, which holds no files of its own.
Uploads belong to the page ([`web/src/uploads.ts`](../web/src/uploads.ts)), so closing the dialog
leaves them running.

An upload has two steps: the bytes are sent as a [resumable upload](items.md#uploads-and-files), and
then the file is placed in the context. It isn't done until both are. The same content under the same
name is one file, so sending it twice is safe. The dialog then says that the file is already there.

**After a reload** the browser no longer has the file's bytes. An unfinished upload therefore waits,
listed as failed, until the person gives the same file again, and goes on from what the service has.
The client compares the name and the size. The service checks the whole content and refuses another
file. An upload that the service refused starts anew. The service drops an unfinished upload after
its `lifetime`, 24 hours by default.

Leaving out a failed upload deletes what was sent. It never deletes a file that was already made.

## The item view

The view ([`web/src/views/item.ts`](../web/src/views/item.ts)) shows a file's content in
web-components' `sl-artifact-viewer`. A type that the viewer doesn't know shows as text when its
bytes are text, and otherwise as a download link.

**A sound** shows as a picture over its controls, and a person chooses the look of the picture. The
viewer keeps no choice, so the client does ([`web/src/sound-look.ts`](../web/src/sound-look.ts)): every
sound opens in the look chosen last, in the browser's other tabs too. The viewer takes the key V only
while it holds the focus, so the client binds V for the rest of the page. For a sound that has no
look to choose, Help still lists V, which then does nothing, because the viewer doesn't tell the page.
While the player's slider has the focus, the app's keys do nothing, since web-foundation takes every
input for a field that is typed in. Only V works there. Escape leaves the slider, and then all do.

**How far a file has been read** comes from two sources: the service's record of its [ingest
runs](ingest.md#what-happened-to-an-item), and the [file's events](events.md#an-items-read)
([`web/src/domains/stages.ts`](../web/src/domains/stages.ts)). While a run goes on, the events move
the steps, and the client reads the record again when the events are ahead of it. Once the run has
ended, the record alone counts, since events age out of their streams. Runs belong to the content,
which files share, so a file can have been read before it was added.

**Process again** retries a run that ended early. When another tab was first, the refusal isn't
shown, because the record already says that a run goes on.

**The details** ([`web/src/views/item-details.ts`](../web/src/views/item-details.ts)) stand beside
the content where the view has room for both, and otherwise open as a dialog over it. Opening,
closing, or moving them never draws the content anew, so a sound plays on and a text keeps its place.
The browser's PDF viewer takes every key while it has the focus, so the key I then does nothing, and
only the buttons work.

**An analysis** also shows its [origin](items.md#analyses). The origin has no field for its kind, so
the client tells the kind from the fields that only that kind has. Its citations open under the
context they were resolved in, which for a bound analysis is the target context, not the chat's.

**Delete** says how many contexts lose the file. An ingest that is running goes on.

## The search view

The view ([`web/src/views/search.ts`](../web/src/views/search.ts)) searches the selected context and
those beneath it ([Search](search.md)). The address holds the query and the filters, so a reload,
Back, and a shared link repeat the search. A query from another view starts without filters.

- **It searches on Enter, not as the person types**, because each search embeds its query through a
  model. The list of all chats asks no model, so it follows the typing.
- **A match is a file, not a hit.** A hit is a text with every place it occurs, and becomes one row
  for each file that holds it.
- **When the semantic ranking didn't run**, the search still answers, by words alone, and a line at
  the foot says why ([Search](search.md#lexical-only-answers)).
- **Times** are entered and shown in the browser's zone, and are UTC in the address.

[`web/src/domains/search.ts`](../web/src/domains/search.ts) holds the table of the fields and the
operators each takes. It offers fewer than the API does: only those that narrow the field.

## The chat views

Three views show chats: a context's Chat tab, where a chat begins; one chat; and the list of all
chats. They read the chat service ([Chat](chat.md)).

The composer always stays at the foot of the view. When a long draft or a low window takes the room,
first the thread shrinks, then the messages that weren't sent, and then the rows above scroll. None
covers another.

### The list of all chats

The page has one such list ([`web/src/all-chats.ts`](../web/src/all-chats.ts)), which moves between
the side pane and its own view at `/chats`. In `places` it keeps its words, context, pages, and
scroll from one visit to the next. In `standard` each visit starts from the address.

A search in the list has two halves. The first finds chats by their name and their context's name.
The second finds the turns in which the words were said ([Chat](chat.md#what-was-said)). It costs the
service more, so it starts later, needs a word of two characters, and shows after the first. Either
half stands when the other fails. It finds what a person and the main agent said, and doesn't find
what a sub-agent said.

### A session's view

The view ([`web/src/views/chat.ts`](../web/src/views/chat.ts)) shows one agent's thread at a time:
the main agent's, or that of a sub-agent chosen above the thread. The address keeps the agent
(`agent`), and the turn to open at (`turn`) when the person came from something said.

**Answers.** An answer belongs to the page
([`web/src/sdk/session-streams.ts`](../web/src/sdk/session-streams.ts)) and streams on while another
view shows. The thread follows the answer only while the reader is at its end.

**While an answer streams**, Enter queues the message, which waits for the answer to end. Ctrl+Enter,
or ⌘+Enter on macOS, interrupts: the message joins the answer at its next model call. Escape stops
the answer. A stopped answer keeps what was committed, and the messages it had taken go back to the
queue. The service gives them back a moment later, so the client ignores a read that comes too early
to show them.

**Citations.** The client turns each `[hN]` in an answer into a link to the first place that the
handle stands for. A handle that the chat's citations don't hold stays plain text.

**Saving an answer** makes an analysis from one turn of the main agent.

**Delete** reads the chat, and lists what goes with it: waiting calls, unsent messages, and all that
was said, by its sub-agents too. Analyses saved from it stay. It can't be pressed while an answer
runs in this page, and an answer that runs elsewhere makes the service refuse. After the press the
client reads the chat again, and asks anew if anything has changed
([`web/src/chat-deletion.ts`](../web/src/chat-deletion.ts)).

#### Decisions

A call that needs a person's approval ([Chat](chat.md#the-stop)) stands at the end of its agent's
thread ([`web/src/components/waiting-calls.ts`](../web/src/components/waiting-calls.ts)).

- **One press decides.** There is no second question. With several calls waiting, in any agent's
  thread, each press is kept and can be changed, and the press on the last call sends them all. The
  service takes only a complete set. Before that press, a line counts what it will send, the calls
  that act outside, and the calls out of sight.
- **A press must be meant.** Approve, Deny, and "Always allow" take no press until they have stood
  whole in view, uncovered and unmoved, for half a second
  ([`web/src/components/standing.ts`](../web/src/components/standing.ts)). The time starts again when
  the page moves them or when a press would do something else. The person's own scrolling doesn't
  start it again.
- **A call says where it acts.** A call that acts outside the chat's context and those beneath it has
  a red frame and names the place. What the client can't tell, it never takes for inside: until the
  path is read, the call "may act outside"
  ([`web/src/components/call-places.ts`](../web/src/components/call-places.ts)). A press sends nothing
  if a place has changed its path since the call was shown.
- **Names can't deceive.** The model writes the tool's arguments, and a person or the model writes
  the names. They stand apart from the client's own words, with hidden characters written out.
- **After a failure the client asks again.** It keeps the choices, but opens the last one, so that
  only another press sends them. When no answer came, or it broke off, each approved call says that
  it may already have run.
- **Two calls with one `call_id`** can only be denied, because the service can't tell them apart
  ([Chat](chat.md#the-decisions)).

A message sent while calls wait is queued until they are decided.

### Messages that weren't sent

Text that is typed and not sent is kept for each chat, in memory. From the press on, it is a message,
and the client keeps a copy of it until the service has it
([`web/src/sdk/unsent-messages.ts`](../web/src/sdk/unsent-messages.ts)).

What the answer to the request tells:

- **2xx:** the service has the message, and the copy goes.
- **4xx:** it wasn't sent.
- **Anything else**, such as no answer, a 5xx, or a page that closed meanwhile: the client reads the
  chat for some seconds to find out. The message is found, wasn't sent, or may have arrived.

A message that wasn't sent stands over the composer with its reason, and a notice leads to it. Only a
person's press sends it again. That press reads the chat first. It sends nothing if the message is
there or the chat can't be read, and it asks for a second press if the message may have arrived.

A lock for each copy keeps two tabs from sending it at once
([`web/src/sdk/page-locks.ts`](../web/src/sdk/page-locks.ts)). A browser offers its own locks only
over HTTPS or on localhost. Over plain HTTP from another host the client keeps the lock in
`localStorage` instead, and a message that was being sent when the page was reloaded can take ten
seconds to show.

**The promise ends at the browser.** A browser may repeat a request by itself when a connection it
reused closes with no answer, and the service takes the repeat for a second message. For the same
reason, a message that may have arrived goes twice if the person sends it again and it had.

## The signal-flow view

`/signals` ([`web/src/views/signals.ts`](../web/src/views/signals.ts)) shows how long one ingest job
took in each layer it crossed, as the events arrive, and what waits or is retried. The comment on
`jobWaterfall` in [`web/src/domains/signals.ts`](../web/src/domains/signals.ts) defines each lane.

To read it correctly, know what it can't show:

- **It shows only what it read.** It reads the [relay](events.md#where-a-read-starts) from the moment
  it opens. A job that began earlier shows from its first event read, and a reload starts empty.
- **The upload lane** shows only for a file uploaded from this page.
- **The model calls lane** is go-ai's whole call. The gateway's own time is inside it and isn't told
  apart.
- **The queue** is that of jobs not yet started, counted from their events. The depth of the work
  queues, Bunrei's and Mikoshi's own, and the redeliveries of [Mikoshi's
  follows](ingest.md#following-a-job) don't show.

## Limits

**From the API:**

- The search shows one page of hits at the service's default size.
- After a reload, a queued message to a sub-agent no longer says whom it is for, because the chat's
  read doesn't name the sub-agent.
- After a reload, a saved answer no longer links to its analysis and can be saved again, as a second
  one, because the chat's read doesn't name the analyses.
- A chat's read lists decided calls of sub-agents that wait for a slot among those pending. The
  client leaves out each that has a `decision`.

**From the stack's libraries.** Moving the client's own elements into web-components and its services
into web-app-sdk (the backlog goal `mikoshi-web-graduation`) is the time to lift these:

- `sl-upload-dropzone` has no waiting state, so an upload that waits for its file shows there as
  failed. It shows a message only on a failed row, so the dialog says elsewhere that a file is
  already in the context.
- `sl-search-results` takes a match of a name and a snippet, so a match shows neither its source's
  kind nor its score. It marks the query as one phrase, not each word.
- `sl-composer` binds no key and sends nothing while an answer streams, so the views bind Enter,
  Ctrl+Enter, and Escape themselves.
- `sl-chat-thread` holds one thread, has no queued state, no actions on an item, and no addressee.
  So the client swaps the thread's items with the agent, lists queued messages and answers to save
  apart, and doesn't say to whom a redirected message was first sent.
- web-app-sdk's `Client.stream` drops the body of a 202, so the client doesn't learn a queued
  message's id from it.
- The elements can't import web-components' Markdown renderer, so the preview of an answer to save
  strips the Markdown by its own rules, and may differ from the thread at an edge of the syntax.

## What is planned

- **`chat-usage`** shows how much of the model's context a chat uses. Its room at the end of the
  chat's status bar is empty until then.
- **`narrow-layout`** gathers the side pane and each view's tools in one place at narrow widths.
- **`context-activity`** adds a context's activity to its view.
- **`standing-analyses`** adds an analysis's versions to its view.
- **`lineage`** adds the walk from a citation or a match back to the source bytes. A placeholder in
  the Citations dialog stands for it.
- **`admin-overlay`** adds an overlay for Bunrei's prompt overrides, Mikoshi's agent prompt
  (`agent-prompt`), and the embedding spaces (`space-switch`).

One question is open: which chats, if any, a context's own view lists beside its files.

## Rejected alternatives

- A third pane that docks the chat beside the view.
- Links to the views in the side pane, instead of a tab row.
- The context in the query (`?context=`, a flat `/search`), instead of in the path.
- A Search tab, instead of the header's search field.
- Filters edited in the search view itself, instead of in a dialog.
- A choice of how many matches to read, instead of the service's default size.
- A local element for the hits, instead of `sl-search-results`.
- A file's name on each of the search API's occurrences, instead of a read of each file.
- Shoelace's `sl-tree` for the context tree: its styling works against web-foundation's sheets, and
  its `sl-` tags collide with those of web-components.
- Every combination of palette, space, and type in the [screenshot
  review](../web/README.md#screenshots), 16 of them, instead of web-foundation's six profiles.
