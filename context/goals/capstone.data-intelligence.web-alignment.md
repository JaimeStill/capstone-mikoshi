# goal · capstone.data-intelligence.web-alignment

- **State:** brief ready
- **Task:** drawings
- **Branch:** none

## Tasks

1. [x] drawings
2. [ ] chats
3. [ ] places
4. [ ] approvals
5. [ ] item-details
6. [ ] screens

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
- Changes: `web/`, its tests, the documents and notes that describe it or how to run it, and version pins
  across the repository. No service code, migration, or `sdk/`: what
  the service or a library lacks becomes a proposal.
- Leaves as they are: how messages read, as in the native client; what a library draws,
  such as a search result's rows; the browser's players and PDF viewer; and the Signals page.
- Publishes: pull requests in capstone-mikoshi and the goal's record; the goal's file in standards-lab,
  for the new tasks; and drawings as private artifacts with made-up content. The lead merges.
  No tag, image, or release, and nothing elsewhere before sync.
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

## Task brief · drawings

**Problem**

Five tasks will change nearly every screen of the web client, in two layouts. Four questions are open.

**Behaviors**

*In every drawing*

1. Each is one page, with the page it frames beside it, that loads nothing from outside, asks one question, and switches between its answers, the layouts `standard` and `places`, the widths 390, 768 and 1280, light and dark, and its cases. It opens on the recommended answer, says what each costs, and lists apart what is already decided.
2. The app stands in a frame of its own, as wide as chosen, with the client's real stylesheet, icons and accent and the real elements of web-components 0.16.
3. What two drawings both show is the same in both: header, strip, tree, rows, bar of actions, dialogs, contexts and files.
4. What matters to the question can be pressed, by pointer and by keyboard.
5. All content is made up. It has a name of over 120 characters, a context path five deep, a list longer than its region, an empty place, a failure, and something that waits.
6. In no answer, layout, width, scheme or case does anything reach out of the frame, is text cut without an ellipsis, or does the frame's page scroll. A planted overflow fails the check.

*1 · Chats. In `standard`, where does a person open the list of all chats?*

7. Answers: **as the native client** (recommended): T from anywhere, and "All chats" in a context's Chat tab, which keeps that context's own chats. Costs: nothing in the header shows it. **A header button**: one more where a phone has least room. **The tab is the list**, narrowed to the context: a context's tab can then show other contexts' chats. **A switch in the side pane**: `standard` becomes nearly `places`. In `places` the list always stands beside a chat, or alone on a narrow window.
8. Shown: the list, its field, the choice of a context, a new chat, and an open chat with Citations, Answers, Rename, and Delete by itself.
9. Typing finds by name and context at once. Conversations come below a moment later and move no row, each with its passage and who said it. A press opens the chat at that turn, with no words marked.
10. Cases: loading, no chats, nothing found in the chosen context with the way to look in all, a failed read, a chat that waits for a decision, one with no name, more pages. Delete names the chat and what goes with it, and is refused while an answer runs. A refused message stands over the composer with its reason, Send again and Discard, in a new chat too.

*2 · An approval. How does it say that it acts outside its chat's context?*

11. Answers: **as the native client** (recommended): a sentence in the danger color under the tool's name, "target: …, outside …". Costs: long arguments push it far from the buttons. **That sentence just above the buttons**, with an icon: far from the name. **Two lines, "This chat" and "Acts in"**, on every call: the ordinary call shows it too. **A marked frame and a tag**: loudest, and may wear off.
12. The order is fixed: tool, whose call, target, arguments, "Always allow" with the rule it adds, "Add a reason", what a press does, then Approve and Deny, equally strong.
13. "A call arrives" plays the half second: Approve, Deny and "Always allow" look disabled and take no press until they have stood still, and again when anything but the person moves them.
14. Cases: one call; three, where a press is kept, can be changed, and the last button says "and send all"; a target inside, outside, and not known; a call whose agent isn't known; a sub-agent's call while the answer runs; two calls with one name, for which nothing can be sent; a call that no longer waits; refused decisions, the choices kept.

*3 · A file's details. How much of its history does Events show?*

15. Answers: **the steps alone** (recommended, as the native client today), each with its state, how long it took, its attempt, and why it failed. Costs: an old file's single events are seen nowhere. **Steps that open to their events**: the app draws its own steps, and a long file has hundreds of events. **Steps, then a log of all events**: complete but hard to read.
16. Details are closed until asked for, by a button or I: beside the content where both have room, a drawer where not, the whole window at 390. Escape, Close, or a press beside a drawer closes them, and the content stays where it was.
17. The bar beside the name is Download, Details, and Delete by itself.
18. Cases: read; being read; failed, with one line under the bar, "See why" and "Process again"; read in part; events partly gone; content that can't load; an analysis with its origin; a file in many contexts.

*4 · Every screen. Which row do the app's lists have?*

19. Answers: **the native client's row for every list the app fills** (recommended), items included: a line under each, the status directly after the name, one quiet line, an icon where kinds differ. Costs: the app draws its own list of items, and search results still differ. **The library's row for items, the native row for chats**: nothing to own, and two kinds of row. **The library's look for all**: the status stands at the far edge, and a chat's context has no place.
20. Shown: the header giving way by its room, the strip, the side pane open, closed and as a drawer, a context's items with its bar, search with its filters, Upload, Notices, Settings, where choosing Layout changes the layout, Help with its new keys, and not found.
21. Cases: the root; a query context; an empty context with its next step; deleting a context, which says that its chats go too; no matches; loading; a refused read; an upload that failed, in its own row.

**Test seams**
- The framed page, opened from its file in the pinned headless browser, where one interface, the same in all four, reaches every state; and the outer page once, to show that its switches reach the framed one.

**Slices**

No upgrade slice: nothing here merges, and `chats` moves the pins.

1. The base: the frame and its switches, both layouts' shell, the shared parts and content, what makes the one file, and the check, shown on one context page. The lead publishes it first.
2. Chats.
3. An approval.
4. A file's details.
5. Every screen.

Slices 2 to 5 can run at the same time: each needs only the base and writes its own files. What the base lacks goes to the lead. Then a fresh agent holds the four side by side, and says what can't be built.

**Out of scope**
- Any change to a repository.
- How messages read, Signals, a viewer's own controls, and dialogs that don't change.
- What only the native client has: Back, Forward, Undo, "Open a copy".

**Door**

Two-way: private pages.

## Progress

drawings: slices 5/5 done, in `.agent/state/drawings/`, which git ignores: its README says how a
drawing is built and checked
- the base is a private artifact, https://claude.ai/artifact/NU4bt8gJ1U5kivr6nGd7Pv
- decided without the architect: the strip says "Contexts", as the goal's file does, where the
  native client says "Files"; an opened chat stands at the turn found, with no words marked.
- decided without the architect: a sub-agent's waiting call says where it works, in each answer of the
  drawing, where the native client names a call's target alone.
- found: Mikoshi drops its own events after a week, and Bunrei a job's after 30 days, so no answer to
  the third drawing shows an old file's.
- the drawings, private artifacts: chats https://claude.ai/artifact/EdTYpBaxTqqp4yF8NKbJyH · approval
  https://claude.ai/artifact/T4jRp3hoySSFapQx5ggPFr · details
  https://claude.ai/artifact/K3S4UhDccyWizA6hwb2RYb · screens
  https://claude.ai/artifact/3sg6NemvoeDKt6kBt72rTc
- checkpoint 1, the architect's answers (2026-12-30): each recommended answer but the approval's,
  service change allowed, retro R1 to R5 ticked. Waits: how the libraries are aligned, which changes
  the goal brief's limits.

## Decisions

- goal: the architect tries the result after `drawings`, `approvals`, and `screens` (2026-12-29).
- goal: "every screen and we should incorporate the places layout": `places` is a choice beside
  `standard`, the default (D15, D32 in spike-rust-clients `docs/design-principles.md`).
- goal: a chat's messages "match the native client" of today. The page look (D21) and an answer that
  doesn't scroll while a person reads (D22) are left out: the native client never built them.
- goal: the whole repository's pins move in the first slices of `chats`, with no service code changed
  and the integration suite run before the merge. A pin that needs service code to change is held,
  with its reason. The currency command misses marathon 0.27.0 → 0.28.0.
- goal: `chats`, `places`, and `approvals` change the same view, so they run one after another.
- drawings: has no pull request, and counts as merged once its drawings are reviewed. They draw what
  web-components 0.16 draws, from the native client's drawings in
  `~/experiments/spike-rust-clients/.agent/reports/` (`m4-directions`, `m4-filter`, `m4-item`,
  `m4-lists`, `kit`).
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

- coordinator · roadmap/web-client-backlog.toml: propose to web-components: a thread that shows a
  given turn, a composer that takes the focus, a stage done in part, a row with its status after the
  name.
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose trimming `narrow-layout` by
  what `screens` has built.
