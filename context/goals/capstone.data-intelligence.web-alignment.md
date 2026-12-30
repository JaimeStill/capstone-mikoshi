# goal · capstone.data-intelligence.web-alignment

- **State:** building
- **Task:** library
- **Branch:** none

## Tasks

1. [x] drawings
2. [ ] library
3. [ ] chats
4. [ ] places
5. [ ] approvals
6. [ ] item-details
7. [ ] screens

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
3. After `screens`, the last task: you open a file's Metadata and Events beside its content, for one
   that was read and one that failed, then go through every screen but Signals, at 390 and 1280 wide.

**Limits**
- Changes: `web/`, its tests, the documents and notes on it, and version pins across the repository;
  web-components, in `library`; and in the service, only which agent a waiting call names and taking
  decisions by its `id`. No other service code, migration, or `sdk/`: what is lacking is proposed.
- Leaves as they are: how messages read; the browser's players and PDF viewer; and Signals.
- Publishes: pull requests in both repositories, the goal's record and file, and private drawings with
  made-up content. The lead merges. Releases web-components v0.17.0; no other tag, image, or release,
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

## Task brief · library

**Problem**

The architect chose one row for every list, a mark for an approval that acts elsewhere, and three
smaller abilities. web-components v0.16.0 has none of them. Its rows are framed buttons with the
status at the far edge, a chat can't be opened at a turn, the message field can't be given the
focus, and a step done in part has to say Failed. The web client's next tasks build on these, so
they are released first.

**Behaviors**

*The row*
1. A thin line ends each row, from edge to edge, with no frame and no gap. The name is in regular
   weight. The status stands directly after it, a dot before its words, in the hue of its tone. A
   blank status shows neither dot nor space. All else is one quiet line under the name, a middle dot
   between its parts; where it wraps, no dot begins or ends a line.
2. A selected row has a tint and a bar at its inline start and moves nothing. The focus ring is
   whole, inside the row. Pointing at a row tints it.
3. The row is one sheet of the package with documented classes, so an app can give lists of its own
   the same row. It also has places for actions at the row's end and for a line beneath. An app can
   set the row's inline inset, to line it up with its page.
4. `sl-entry` and `sl-document-list` show that row. Every entry has an icon: image, audio, video,
   table, directory, or else file, by its content type. The quiet line has size, type, the host's
   own parts, then the date without its time; the whole time stays in the element's `datetime`.
5. A file or document may carry `type_label`, words shown in place of its media type, and `details`,
   a list of short texts shown before the date. Blank ones show nothing. Without either, the media
   type shows, breaking at its separators as today.
6. `sl-search-results` shows the same row: icon, name, and the snippet as the quiet line, the query
   marked as today. "in name" stands after the name, as a status does; a match in the content says
   nothing of its field. A match may carry `content_type`, which chooses its icon; without it, the
   file icon.
7. Status lines, paging, loading, error and empty states, events, and what is announced for each
   entry's kind stay as they are.

*The approval*
8. A call in `sl-call-decisions` may carry `warning`, a short text. The call's frame is then in the
   danger color, and a filled tag beside the tool's name shows the text whole, breaking after a
   slash or between words. The tag is part of the call's accessible name. A blank one shows nothing.
   The component knows nothing of contexts: the host writes the words.

*The chat*
9. `sl-chat-thread` has `showItem(index)`, the place of an item in `items`. Called directly after
   `items` is set, it wins over opening at the end. The item's start comes to the top of the
   thread's frame, or as near as the end allows, at once and without animation. It answers whether
   it did: false for an item that isn't there or isn't shown, or a thread not held to a height. It
   moves no focus and scrolls nothing but its own frame.
10. After that the thread's own rules hold: a reply that grows leaves the reader in place unless
    they are at the end, and a message they send brings them to it.
11. `sl-composer`'s `focus()` puts the cursor in its field, also when called before its first
    render, and takes the browser's focus options. A disabled composer takes no focus.

*The steps*
12. `sl-stage-timeline` has the state `incomplete`: orange, a dash as its marker, "Incomplete" as
    its label, with its time, duration, attempt, note and reason. It isn't the current step. A step
    that moves into it moves no other part.

*All of it*
13. In every profile, light and dark, at 390 and 1280 wide, nothing scrolls sideways or is cut
    without an ellipsis: a name of 130 characters, a long media type, a hundred rows in a held list,
    a warning with a path five deep.
14. No name in the public contract or the documents is one application's.

**Test seams**
- Each element's public contract on the built package in the pinned headless browser: properties and
  methods in; boxes, computed colors, accessibility tree and events out.
- The specimen pages, which show every new state at both widths.

**Slices**
1. **Upgrade.** Every trailing pin moves. Done when the currency command exits 0 and the check
   passes.
2. **The row, in `sl-entry` and `sl-document-list`** (1 to 5, 7).
3. **The row in `sl-search-results`** (6, 7).
4. **The approval's mark** (8).
5. **The thread and the composer** (9 to 11).
6. **The incomplete step** (12).
7. **The release, prepared.** Version 0.17.0, its changelog with what a consumer must change, the
   documents read against the code, and captures of every changed specimen, with the overflowing
   cases of 13, at 390 and 1280, light and dark.

**Out of scope**
- Any change to web-foundation, web-icons, or an application.
- One press that decides an approval, and its half second of rest.
- Arrow keys between rows, and buttons inside a row of `sl-document-list`.
- The rows of `sl-event-log` and `sl-upload-dropzone`.

**Door**

One-way at the tag alone: a released version is never cut again. All before it is two-way.

**Release**

`v0.17.0` in web-components.

## Progress

library: slices 6/7, the seventh, the release, under way on `library` in `.agent/worktrees/library/`
- marathon v0.29.0 is released, with the quiet rules, and isn't installed here yet: 0.28.0 is.
- decided without the architect: the library's approval card gets the frame and the tag, and not the
  press that decides at once: that is proved in Mikoshi first.
- redirect, checkpoint 1: the architect widened the goal brief to web-components, released as v0.17.0,
  and to one service change (2026-12-30).

## Decisions

- goal: the architect tries the result after `drawings`, `approvals`, and `screens` (2026-12-29).
- goal: "every screen and we should incorporate the places layout": `places` is a choice beside
  `standard`, the default (D15, D32 in spike-rust-clients `docs/design-principles.md`).
- goal: a chat's messages "match the native client" of today. The page look (D21) and an answer that
  doesn't scroll while a person reads (D22) are left out: the native client never built them.
- goal: the whole repository's pins move in the first slices of `chats`, with no service code changed
  and the integration suite run before the merge. A pin that needs service code to change is held,
  with its reason.
- goal: the lead works quietly, and writes only for a review, a decision, a problem, or the finished
  goal, each with a notification (marathon v0.29.0).
- goal: `chats`, `places`, and `approvals` change the same view, so they run one after another.
- drawings: what the screens follow, in `.agent/state/drawings/`, whose README says how one is built:
  chats https://claude.ai/artifact/EdTYpBaxTqqp4yF8NKbJyH · approval
  https://claude.ai/artifact/T4jRp3hoySSFapQx5ggPFr · details
  https://claude.ai/artifact/K3S4UhDccyWizA6hwb2RYb · screens
  https://claude.ai/artifact/3sg6NemvoeDKt6kBt72rTc
- places: its strip says "Contexts", as the goal's file does.
- approvals: a sub-agent's waiting call says where it works.
- chats: gives the live tier a small definition of its own under `web/test/live/`, before the second
  checkpoint. The dataset no longer has the `live_steps` and live files that `demo.test.ts` reads.
- chats: corrects `docs/stack.md`, which says that `tree load` loads contexts only.
- chats: a refused first message is lost today, and its empty chat stays (`web/src/views/chat.ts`,
  `web/src/answers.ts`). A delete answers 409 while an answer runs.
- places: the native client's table is `mikoshi-screens/src/arrangement.rs`, its strip
  `screen/areas.rs`. It has no list of one context's own chats: a filter of the list of all chats
  brings that back. C goes to the contexts there (A53).
- approvals: a waiting call has only `id`, `call_id`, `name`, and `arguments`. That the turn holding
  the call settles whose it is, is inferred, and is proved there. `web/src/sdk/answer.ts` prefixes a
  paused sub-agent's call id a second time, and `web/test/unit/answer.test.ts` holds that with an id
  the service never sends: both are corrected.
- approvals: call ids are the model's, so two waiting calls can share a `call_id`
  (`domain/chat/database.go`, `childCall`), and the service then gives both the one decision
  (`domain/chat/interactions.go`, `matchDecisions`). The client keeps choices by `call_id` too
  (`web/src/answers.ts`). Within the limits: keep choices by the interaction's `id`, and never send
  one approval that covers two calls. A test has a main agent's call named like a sub-agent's, both
  waiting, one approved and one denied. Reported by the session of spike-rust-clients (its issue
  170), and confirmed in the code; no real model has been seen to do it.
- approvals: the architect allows one service change: each waiting call names its agent, and decisions
  are taken by the interaction's `id`, with `call_id` still accepted (2026-12-30).
- approvals: "I actually like the 'A marked frame and a tag' variant": a red frame, and a tag beside
  the tool's name that says which context the call acts outside of (2026-12-30).
- chats: in `standard`, T opens the list of all chats from anywhere, and so does "All chats" in a
  context's Chat tab (2026-12-30).
- item-details: Events shows the five steps alone (2026-12-30).
- screens: every list has the native client's row, "and we should align the lower level libraries with
  the updated component designs" (2026-12-30).
- library: its captures are shown at the second checkpoint. A correction then is a later version.
- library, for the client: `sl-call-decisions` is also the tag of the client's own card
  (`web/src/components/call-decisions.ts`), and two can't share a page: `approvals` renames its own,
  which draws the frame and the tag itself.
- screens: `sl-document-list` holds no buttons, so a failed upload's row stands on the library's row
  sheet. The arrows between rows are the client's as well.
- chats: the list keeps room for its scroll bar, or its rows move as the conversations found arrive.
  `sl-chat-thread` has no way to show a given turn, and `sl-composer` none to focus its field: both
  are proposals to web-components, and the client doesn't reach into their shadow roots. A turn can
  be shown by two threads split at it, in the app's own scroller; the cursor waits for the library.
- chats: a message that wasn't sent outlasts a reload. A refused first message keeps its empty chat's
  id for the next try. "Waiting for you" comes from `/api/sessions` alone.
- chats: deleting a context counts first, its contexts by `/children` and its chats by
  `/api/sessions?context=`, and says both.
- approvals: a message that ends the wait has to be sent as an interrupting one, or the service queues
  it (`docs/chat.md`); today's client sends a plain one.
- approvals: the half second needs no shadow root: `scrollIntoView` on the slotted card scrolls the
  thread, and an `IntersectionObserver` sees what clips it.
- item-details: why a file failed stands above the steps, since the timeline can't be scrolled to it.
  Try early whether I and Escape reach the app while the focus is in the browser's PDF viewer.
- item-details: the service gives no page count. In the drawings the wheel doesn't scroll a long text,
  since the viewer's region and the view's both contain it: check the real item view for the same.
  `sl-stage-timeline` has no state for a step done in part: a proposal.

## Pending edits

- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose trimming `narrow-layout` by
  what `screens` has built.
