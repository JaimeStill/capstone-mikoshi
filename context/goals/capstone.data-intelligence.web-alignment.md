# goal · capstone.data-intelligence.web-alignment

- **State:** building
- **Task:** chats
- **Branch:** none

## Tasks

1. [x] drawings
2. [x] library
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

## Task brief · chats

**Problem**

Chats stay until a person deletes them, but the client lists them one context at a time, by date,
and can't name, find, or delete one. A message that the service refuses is lost, and "Save session"
marks what is kept anyway.

**Behaviors**

*All chats*
1. T opens the list of all chats at an address of its own, from any screen, as "All chats" in a
   context's Chat tab does. In a text field T is a letter. C now shows and hides the contexts. Help
   lists both keys.
2. Rows are the library's: the name, "Waiting for you" where a decision waits, the context's path,
   and when it was last active: the time today, else the date. The latest comes first. A chat
   without a name is "Chat of" and its time. "More chats" adds a page and keeps the focus.
3. One field finds chats by name and context as a person types. What was said comes beneath, later,
   and moves no row above it: chat, context, who spoke, passage. No word promises what a sub-agent
   said. Only the newest search shows.
4. Under the field stands the context that narrows the list, with those beneath it, and a way back
   to all. Words and context are in the address, so Back and a reload keep them.
5. Empty, nothing found, loading, unreadable, and a search of what was said that is too short, too
   slow, or failed each say so where it happened, with the next step. Names stay when that search
   fails.
6. A press on something said opens the chat at that turn; if the turn is gone, at its end.
7. The list knows no page or address: it takes what it shows and tells what was pressed, so that a
   side pane can hold it.

*A context and a chat*

8. The Chat tab keeps the context's own chats in the same row, without the path, and the field for a
   first message. "New chat" in the list leads there, the cursor in the field.
9. A chat's heading is its name, with Citations, Answers, Rename, and, apart, Delete. An action that
   can't be used stays and says why. "Save session" is gone.
10. Rename takes up to 200 characters and refuses a blank name.
11. Delete names the chat and what goes: all that was said, what sub-agents did, a waiting call, an
    unsent message. Saved analyses stay. It can't be pressed while an answer runs here; if one runs
    elsewhere, the service's refusal shows.
12. Deleting a context first counts, and says, the contexts beneath it and the chats in all of them.
    Without both counts nothing can be deleted. If the number of contexts changed, it asks again.

*A message is never lost, nor sent twice by the client*

13. Before a message goes, a copy is written to the browser's `localStorage`, under a key of its
    own: text, chat, context, addressee, and the chat's last activity, last turn, and queued ids as
    last read. A first message's copy exists before its chat does, and takes the chat's id before it
    is sent.
14. The copy goes only when the service has the message: any 2xx answer, or a read of the chat that
    shows the text in a queued message or turn that is new since. One such text clears one copy.
15. A 4xx means not sent. After a 5xx, no answer, a stop before the answer began, or a reload while
    sending, the chat is read again for some seconds. If its last activity hasn't changed (for a
    first message, if it still has no name) the message wasn't sent; otherwise it "may have
    arrived".
16. An unsent message stands over the field with its reason, Send again, Copy, and Discard, which
    can be undone until the person sends or leaves. What they are typing isn't touched. A notice
    leads to it from anywhere, after a reload too. If its chat is gone, Copy and Discard remain.
17. Only a press sends it again, to the same chat, as a plain message. The press reads the chat
    first: if the message is there, the copy goes and nothing is sent; if doubt is new, the button
    says "Send again, though it may have arrived" and waits for another press. A double press, or a
    press in two tabs, sends once.
18. Once an answer has begun, its message is the service's: after a stop or a failure the chat is
    read, and the message shows as waiting, never as unsent.
19. If the browser refuses storage, the page keeps the copy and says that it lasts only while the
    page is open.

*All of it*

20. At 390 and 1280 wide, light and dark, by keyboard alone, nothing scrolls sideways or shifts: a
    name of 200 characters, a path five deep, a hundred rows, a long unsent message.

**Test seams**
- The built client in the pinned headless browser over the fixture API, which gains both searches,
  rename, delete, and requests that are refused, dropped before or after they are stored, or held.
- The store of unsent messages and the finder, as units, with storage, lock, clock, and service
  passed in.
- The live tier, on the real service.

**Slices**
1. **Upgrade: every pin but web-components.** No service code changes. Check and integration suite
   pass.
2. **Upgrade: web-components v0.17.0.** The currency command exits 0, or reports only held items.
3. **The live tier's own definition**, and the stack page corrected.
4. **Unsent messages** (13 to 19).
5. **A chat's heading, Rename, Delete** (9 to 11).
6. **The list of all chats, by name and context** (1, 2, 4, 5, 7).
7. **What was said, a chat opened at a turn, and the Chat tab** (3, 5, 6, 8).
8. **Deleting a context counts** (12).
9. **Documents and captures.** The client's documents match the code. Captures of every changed
   screen with 20's overflowing cases, at both widths, light and dark. The live tier runs once.

**Out of scope**
- The layout `places`, approvals, and rows of other lists.
- Text typed but never sent.
- A message id that the service recognizes: proposed.
- Rename or Delete in a list's row.

**Door**

Two-way: nothing is released and no stored data changes shape. Deleting a chat is final for the
person who does it, so 11 and 12 are tested before they merge.

## Progress

library: merged, and web-components v0.17.0 released
chats: all 9 slices built, pull request 50, spec review in its third round, on `chats` in `.agent/worktrees/chats/`; the one live run waits while the gateway overflows to Azure; no pin
was held
- decided without the architect: a message id that the service recognizes, so that a person's resend
  can't double, is proposed as later service work. Until then the client says "may have arrived".
- to tell at the checkpoint: the strip of unsent messages takes up to half the view, a second exception
  to STANDARDS.md's equal shares; Chrome may itself repeat a request whose connection closed unanswered.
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
  A chat opens at a turn by `showItem(index)`, which needs a thread held to a height, and the cursor
  goes to the field by the composer's `focus()`.
- chats: slot what stands under the thread, such as the waiting calls, before `showItem`: what comes
  frames later can scroll the turn out of view when it is near the end.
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
  since the viewer's region and the view's both contain it: check the real item view for the same. A step
  done in part is `incomplete`.

## Pending edits

- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose that deleting a context also
  confirms the number of its chats, and says when an answer runs in one: today the service checks the
  contexts' number alone.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose a message id that the service
  recognizes, so that a repeat is no second message.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose trimming `narrow-layout` by
  what `screens` has built.
