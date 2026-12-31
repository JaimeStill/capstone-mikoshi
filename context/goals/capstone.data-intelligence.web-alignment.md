# goal · capstone.data-intelligence.web-alignment

- **State:** building
- **Task:** settings-row, sound
- **Branch:** settings-row-and-sound; in web-components, sound

## Tasks

1. [x] drawings
2. [x] library
3. [x] chats
4. [x] places
5. [x] approvals
6. [x] item-details
7. [x] screens
8. [ ] settings-row
9. [ ] sound
10. [ ] release

## Goal brief

**Outcome**

In the browser, a person finds any chat they had, by its name, its context, or what was said in it,
and names or deletes it. They see where an approval acts before they give it, and what happened to a
file beside the file. Every screen follows the native client's rules, in a layout they choose:
`standard`, or `places`, where chats have their own place.

**Checkpoints**
1. After `drawings`: you try each changed screen as a drawing, in both layouts, at 390, 768 and 1280
   wide, light and dark, and choose.
2. After `approvals`: in both layouts, you find an old chat by a word said in it, rename it, delete
   another, get a refused message back, and approve a call that acts outside its chat's context.
3. After `screens`: you open a file's Metadata and Events beside its content, for one
   read and one that failed, then go through every screen but Signals.
4. After `sound`: you choose Layout among Settings' rows, and play a sound in each look.

**Limits**
- Changes: `web/`, its tests, documents and notes, and version pins; web-components, in `library`, `settings-row`,
  and `sound`; and in the service, only which agent a waiting call names, decisions by its `id`, and denying one
  agent's calls of one name together. No other service code, migration, or `sdk/`: what is lacking is proposed.
- Leaves as they are: how messages read; the browser's video player and PDF viewer; and Signals.
- Publishes: pull requests in both repositories, the goal's record and file, and private drawings with
  made-up content. The lead merges. Releases web-components v0.17.0 and v0.18.0, and `image/v0.3.0`; no other tag or release,
  and nothing elsewhere before sync.
- Spends: automated checks call no model. Tries and the live tier use the lab's models, one request
  or dataset load at a time, and don't start while the gateway overflows to Azure.
- Runs: one development stack, whose data may be reset, and the integration suite's own. The native
  client's stack isn't touched.

**Must never fail**
- A message a person wrote is lost, or sent twice.
- A call is approved that nobody meant to approve.
- A chat or a file is deleted that wasn't asked for and shown.
- A secret is shown or committed, in a drawing or a capture too.

**Handbook**

context/handbook.md. Readiness test: run three times; last gaps mended.

## Task brief · item-details

**Problem**

What is known of a file stands over its content and takes its room, and what happened to it is lost once
the events are a week old. The wheel does nothing over a long text.

**Behaviors**

*Opening and closing*

1. The bar beside an item's name has Download, Details, and, apart, Delete. The details are closed until
   a person presses Details or I. The same press closes them, as do Close and Escape.
2. They stand beside the content where the view itself has 51em across and 24em down: 19em for them, 32em
   at least for the content. Otherwise they lie over it as a dialog: a drawer at the inline end, or the
   whole screen where that is under 27em wide. The layout and the window's width don't decide it.
3. Beside the content they stay open from item to item, on the tab last chosen, until a reload. Over it
   they close as the item is left. If the room goes they close, and are back once there is room; if it
   comes, open ones stay open beside.
4. Opening, closing, and a change of room neither draw the content anew nor lose its place: a text keeps
   the line at its top, a PDF isn't loaded again, and a sound or a film plays on.
5. Beside the content, opening leaves the focus where it was. Over it, the focus goes to the chosen tab
   and stays inside. On closing, a focus that was inside returns to what opened them, or to Details.
6. Escape closes what lies on top first: a menu, a dialog, then the details. In a text field I is a
   letter. In a player both keys work. The browser's PDF viewer keeps every key while it has the focus:
   there the buttons do it. Help lists I while an item shows.

*What they say*

7. Two tabs, Metadata and Events, by press or arrows, each scrolling by itself under them. Metadata has
   Kind, Type where it isn't a file, Size, Length, Picture size, Added, Contexts, and Status, each only
   where it is known. It names 20 contexts by their paths, then "and 4 more".
8. Events has the five steps alone, told from the service's record of the latest run, which is kept as
   long as the content. Events of the bus move them while a run goes on; once it has ended, the record
   alone counts. What the record lacks is said to be no longer kept.
9. Over the steps stands when the item was processed and in how long, or why it failed, and the steps
   don't repeat that. A step done in part is `incomplete`; one that did nothing before the end failed.
10. A record and an analysis have both tabs too, their first step "Added". An analysis's origin stays
    under its content. Where the content was read before the item was added, Events says so.

*Under the name*

11. An item that isn't wholly read says so under its name, in the drawing's words, with "See why" and
    "Process again" where the run ended. "See why" opens Events at the reason, with the focus there.
12. Where the item's first read has that line, it stays until the item is left: its words change in
    place, at last to "Mikoshi has read all of this file." A change of state is announced, a batch never.
13. "Process again" can't be pressed twice. The steps begin anew, and the focus goes to the line. A
    refusal is said there; if another tab was first, the item is read again. A stopped run says so.
14. An item deleted elsewhere says "This file is gone: it was deleted." in its content's place, with a
    way to its context, when open, opened, or acted on. Its actions say why they can't be used.
15. If events are no longer heard, or the record can't be read, Events says so and offers to try again.

*Room*

16. The content alone scrolls, so the wheel, a finger, and the keys move a long text anywhere over it. An
    analysis shares the height with its origin. What stands over them takes half the view at most, and
    scrolls past that.
17. Nothing shifts as the item, its paths, its steps, or its end arrive. While a run goes on, the place
    of the reason is held at four lines, and a longer one scrolls in it.
18. At 390, 768, and 1280 wide, light and dark, in both layouts, by keyboard alone, nothing scrolls
    sideways: a name of 200 characters, 25 contexts, a path five deep, a reason of 2,000 characters.

**Test seams**
- The built client in the pinned browser over the fixture API, by real keys, pointer, and wheel. I and
  Escape are pressed on the page, in a text, a player, a field, a menu, and the PDF's frame.
- As units: the steps from a record and events, for each outcome, a retry, and a record with gaps.
- The live tier, which opens Events by I and reads the steps there.

**Slices**
1. **Upgrade** whatever trails by then.
2. **The steps from the record** (8 to 10): `domains/items.ts`, `domains/stages.ts`, unit tests, the
   fixture API and relay. Beside 3.
3. **One bar of actions:** `views/chat-head.ts` becomes the bar of a chat and of an item, in a new file;
   `views/chat.ts`, `app.css`, the chat's tests, which hold it unchanged. Beside 2.
4. **The details, and the content's room** (1 to 7, 16): a new file for the details, `views/item.ts`,
   `app.css`, the tests of `item`, `stages`, `item-delete` and `layout`. The
   placeholder goes; the state and Retry stay under the name. The wheel's test comes first. After 2, 3.
5. **The line under the name, and what happens meanwhile** (11 to 15, 17): `views/item.ts`, the details,
   `app.css`, `retry` and `stages` tests, their recorders. After 4.
6. **The walk, the live tier, captures, and documents** (18): `walk.test.ts`, where an item loses its
   leave to shift and joins with its details open, and failed; `demo.test.ts`, the screenshots,
   `docs/client.md`, `web/README.md`. The live tier runs once. After 5.

**Out of scope**
- Single events, earlier runs, a count of pages, stopping a run, the viewer, the players, and Signals.
- The rows and heads of other screens, which `screens` does; it takes the bar from here.

**Door**

Two-way: nothing is released or stored, and the service isn't changed.

## Progress

- the architect, 2026-12-31, on checkpoints 2 and 3: pull requests 53 and 54 go in, and are merged; filters stay as
  they are, to be drawn later; STANDARDS.md takes the three widths in both layouts and the unsent strip's half; of the
  retro, R1, R2, R5, and R6. R3 and R4 were not chosen.
- redirect, 2026-12-31: Layout among Settings' rows, as the native client has it, and a sound that shows itself, as
  decided on the drawing "Seeing a sound play" (https://claude.ai/artifact/BvDW1ncMuSRQHjnQ8JCyw1, 2026-12-28). The
  architect added both as tasks and approved the release of web-components v0.18.0 with both, once reviewed. So the
  limit on the players no longer holds for sound; video stays the browser's. One more checkpoint after them.
- redirect, 2026-12-31: "This goal should be include a final image release that we can push to our home lab
  deployment". The task `release`: `image/v0.3.0`, after the last checkpoint is accepted; before it, the upgrade from
  v0.2.0 is tried on a throwaway stack with data. The architect changes the cluster themselves (`~/lab-platform`,
  whose CLAUDE.md says so, `dev/capstones/mikoshi.yaml`, today at 0.2.0): they get the change and its steps.
- to tell at the checkpoint: the native client doesn't draw sound yet: its part A is merged, its wave (pull request
  430) was closed unmerged as the experiment ended. The lead had said that it does.
- settings-row: reviewed at f3adba9 on `settings-row` of web-components, in its `.agent/worktrees/`; Mikoshi's side
  waits for v0.18.0.
- sound: probed; its brief is `.agent/state/briefs/sound.md`; slice 1, the wave, is being built on `sound` there. A
  recording is read in pieces of 10 seconds, some 81 to 108 MB for an hour, where one read takes 2.6 GB and more.
- decided without the architect, to tell: the page keeps the look; no F and no full display, proposed as a task of
  its own; the viewer takes V only while focused, and Mikoshi binds it on an audio file's page.
- to tell: nothing of the sound was tried in Firefox or Safari, on real loudspeakers, or over Bluetooth.
- the retro's R6 is merged (pull request 55), with a mend: files upload over plain HTTP from another machine.
- the retro's R1, R2, and R5 are merged (pull request 56): `mise run fonts`, no test on a stale build, `mise run walks`.
library: merged, and web-components v0.17.0 released
chats: merged (pull request 50); no pin was held, and the live tier passed on it (2026-12-30)
places: merged (pull request 51); air is at 1.69.0
approvals: merged (pull request 52); tried on the real service with the lab's models at cfca52c: one press
started one sub-agent outside its chat's context, and the answer ended
- decided without the architect: the service also refuses to approve a call whose `call_id` another call of
  its agent's turn has, though that one has run: the wrong call ran, as a test showed. A denial goes on.
- decided without the architect: text typed and not sent is kept, while the page is open, for each chat;
  T always leads to the list of all chats, as drawn, where the native code now goes to the last chat.
- to tell at the checkpoint: with scroll bars that take room, a chat's view ends 15px before other views.
- to tell at the checkpoint: at 390px the strip takes a further line or two from the chat, and an agent's name
  of 200 characters leaves the thread about 150px high.
item-details: built and reviewed at 8ddd36f, CI passes, draft pull request 53, on `item-details` in
`.agent/worktrees/item-details/`; not merged until the architect has reviewed it
- redirect, 2026-12-30: "continue pressing on with as much as you can accomplish … consolidate into a
  single checkpoint": checkpoint 2 is held with what follows it, once the architect says they are awake.
  Until they have answered it, `item-details` and `screens` are built and reviewed, and not merged.
- the architect, 2026-12-30: a file open here and deleted elsewhere is A: the person stays, and is told.
- to tell at the checkpoint: I and Escape don't reach the app while the browser's PDF viewer has the focus.
screens: built and reviewed at 953e9f3, draft pull request 54, on `screens` in `.agent/worktrees/screens/`, with
`item-details` as of 8ddd36f. Its brief is `.agent/state/briefs/screens-draft.md`, with the builders' facts beside it
- decided without the architect: a failed upload that arrives moves no row that is pointed at or focused; a
  double-click on "Leave it out" leaves out one; at 390px the header's search is a button.
- to tell at the checkpoint: files are listed in creation order, where the drawing has the newest first: the
  service gives no other order.
- the live tier passed on `screens` at 953e9f3, with the lab's models (2026-12-31)
- the checkpoint's data is in the development stack, under `harbor`: five chats, one of them with a call that
  waits and acts outside; `cranes` has a file that failed, `night-gate-procedure.md`. The stack is the
  lead's, and so is the server on 8080 (`.agent/state/builds/checkpoint-2-3`, from 953e9f3).
- to ask at the checkpoint: filters in plain words, "Added on or after" for `created_at ge …`? Recommended:
  leave them, as the native client has them, and draw it later. It is built as they are.
- to ask at the checkpoint: may STANDARDS.md, "Design", say 390, 768, and 1280 in both layouts, and name
  the strip of unsent messages as the second exception to equal shares? Recommended.
- decided without the architect: a message id that the service recognizes, so that a person's resend
  can't double, is proposed as later service work. Until then the client says "may have arrived".
- to tell at the checkpoint: the strip of unsent messages takes up to half the view, which leaves about
  four lines of the chat at 390px: a second exception to STANDARDS.md's equal shares, not written there.
- to tell at the checkpoint: Chrome may itself repeat a request whose connection closed unanswered.
- decided without the architect: a first message whose chat is made after the person left no longer
  takes them back to it.
- marathon v0.29.0 is released, with the quiet rules, and isn't installed here yet: 0.28.0 is.
- decided without the architect: the library's approval card gets the frame and the tag, and not the
  press that decides at once: that is proved in Mikoshi first.
- redirect, checkpoint 1: the architect widened the goal brief to web-components, released as v0.17.0,
  and to one service change (2026-12-30).

## Decisions

- goal: the architect tries the result after `drawings`, `approvals`, and `screens` (2026-12-29).
- goal: a chat's messages "match the native client" of today. The page look (D21) and an answer that
  doesn't scroll while a person reads (D22) are left out: the native client never built them.
- goal: the lead works quietly, and writes only for a review, a decision, a problem, or the finished
  goal, each with a notification (marathon v0.29.0).
- drawings: what the screens follow, in `.agent/state/drawings/`, whose README says how one is built:
  chats https://claude.ai/artifact/EdTYpBaxTqqp4yF8NKbJyH · approval
  https://claude.ai/artifact/T4jRp3hoySSFapQx5ggPFr · details
  https://claude.ai/artifact/K3S4UhDccyWizA6hwb2RYb · screens
  https://claude.ai/artifact/3sg6NemvoeDKt6kBt72rTc
- library: its captures are shown at the second checkpoint. A correction then is a later version.
- screens: slot what stands under the thread, such as the waiting calls, before `showItem`: what comes
  frames later can scroll the turn out of view when it is near the end.

## Pending edits

- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose that deleting a context also
  confirms the number of its chats, and says when an answer runs in one: today the service checks the
  contexts' number alone. The same for a chat: a delete that names the last activity it was shown,
  refused when that has changed.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose a message id that the service
  recognizes, so that a repeat is no second message, and the same for a request of decisions: Chrome was
  seen to send one press up to 7 times when a reused connection closed unanswered.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose trimming `narrow-layout` by
  what `screens` has built.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose that the service's refusals that
  a person reads say "chat", not "session".
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose in `sdk/` that an allowed call
  and a waiting call of one turn with the same id are told apart: today the allowed one runs again.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose for web-components that
  `sl-chat-thread` keeps its place on a resize, or exposes the frame that scrolls: the client finds it
  inside the element's shadow root (`web/src/views/chat.ts`).
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose a field in the problem that names
  the call that can't be approved: the client finds it by the words "can't be approved" in the detail
  (`barredBy`, `web/src/answers.ts`), so a rewording would break it.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose for web-components that
  `sl-stage-timeline` can hold the room of a stage's note, and that `sl-artifact-viewer` exposes the frame
  that scrolls: the client styles the first's shadow root (`web/src/views/item-details.ts`) and finds
  `.body` in the second's (`web/src/views/item.ts`).
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose for web-components that
  `sl-search-results` binds the arrows, Home, and End itself: the client binds them through the element's
  shadow root (`web/src/views/search.ts`).
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose that a context's items can be read
  newest first.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: add `context-activity`, which
  `context/README.md` and `docs/client.md` call planned, or drop it there.
