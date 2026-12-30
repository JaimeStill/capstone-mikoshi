# goal · capstone.data-intelligence.web-alignment

- **State:** building
- **Task:** approvals
- **Branch:** none

## Tasks

1. [x] drawings
2. [x] library
3. [x] chats
4. [x] places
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
  decisions by its `id`, and denying together the calls of one agent that share a name. No other service code, migration, or `sdk/`: what is lacking is proposed.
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

## Task brief · approvals

**Problem**

An approval doesn't say where a call acts, and a choice is kept and sent by a name that the model made
up, which two waiting calls can share: one approval then covers both. A press can also land on a button
that has only just come to stand there.

**Behaviors**

*The service*

1. Each waiting call has `agent`: the sub-agent's id, or `null` for the main agent. It stands in the
   chat's read and in the events `interaction_required` and `subagent_paused`. `call_id` stays as it is.
2. A decision names its call by `id` or by `call_id`. With neither, or with two that name different
   calls, the answer is 400. Decisions by `id` tell apart any two calls of different agents.
3. A `call_id` that two waiting calls share decides neither: 400, which says to decide by `id`. So is a
   call decided twice, once by each name. After any refusal every call still waits.
4. Two waiting calls of one agent with one `call_id` can't be told apart once they run. Approving either
   is refused with 400. Denying both, by `id` or by an interrupting message, denies both and goes on.
5. An older client, which sends `call_id` alone, works as before, but for the shared name in 3 and 4. No
   migration, and no event on the bus changes.

*Where a call acts*

6. A call acts in the context it targets, or in that of the sub-agent it names, or else in that of the
   agent that asks. If that is neither the chat's context nor beneath it, the call has a red frame, a tag
   beside the tool's name, "Acts outside <the chat's path>", and the place's path under the name.
7. While a path is being read, or if it can't be, the tag says "May act outside …". A call whose agent
   the chat doesn't list says "It can't be told which agent asks", and stands in the main agent's thread.
8. Contexts are named by paths, in "Always allow" too, which says what rule it adds, and where. It can't
   be ticked while that isn't known. A call stands at the end of its agent's thread, as now.

*A press*

9. One press on Approve or Deny decides, and "Send decisions" goes. With several waiting, in any thread,
   a press is kept and can be changed. The last says "Approve and send all" or "Deny and send all", over
   a line that counts the choices it sends and those out of view. "Always allow" and the reason come
   before.
10. Approve, Deny, and "Always allow" take no press, and look disabled, until they have stood whole in
    view, uncovered, for half a second. It starts again when anything but the person's own scrolling, or
    their opening the reason, moves them, and when what a press would do or where it acts changes. So
    after a change of layout, width, or agent, and when the page was out of sight.
11. The half second counts drawn frames by a clock that only runs forward, a gap as 0.1 s at most, so a
    stalled page is no head start. Reduced motion changes nothing: no animation tells of it.
12. A press counts if it began and ended on one button that was ready both times. A held Enter or Space
    does nothing, nor does one that began elsewhere. A second press decides no other call.
13. Each button's description gives a screen reader the tool, who asks, where it acts, and the line above
    it. A waiting call is announced once, and takes no focus. A press by such a tool is held as any
    other.

*What happens meanwhile*

14. Decisions go by `id`, once. Until the service answers, nothing can be pressed. If they are refused,
    no answer comes, or the answer stops before the choices are kept, the chat is read again. What still
    waits keeps its choices, but the one pressed last is open again and says why, and, after a stop, that
    a call may have run already. Nothing is sent again by itself.
15. A call decided elsewhere, as in another tab, keeps its room and says "This call no longer waits." If
    all that is left is chosen, the last is asked again. The chat is read anew when the page comes back
    into sight. A new call never takes an old one's choice.
16. A message sent while calls wait is queued, and says so. With two calls as in 4 there are no buttons:
    the card says that sending a message ends the wait and denies every call, and it interrupts.
17. At 390, 768, and 1280 wide, light and dark, in both layouts, by keyboard alone, nothing scrolls
    sideways or shifts: a path five deep, a name of 200 characters, a long call, three calls.

**Test seams**
- The routes over the scripted store, and the integration suite with a scripted model: a main agent's
  call named like a sub-agent's, both waiting, one approved and one denied; two sub-agents' the same.
- The built client in the pinned browser over the fixture API, pressed by real pointer and key input. The
  half second also as a unit: random orders of moves, frames, and presses.

**Slices**
1. **Upgrade** the three `aws-sdk-go-v2` pins (`go.mod`, `go.sum`); air's comes with `places`. Now.
2. **The service** (1 to 5): `domain/chat/`, its tests, `integration/bound_test.go` and
   `interactions_test.go`, `docs/chat.md`. Now, after 1, beside `places`.
3. **The half second** (10 to 12), as new files alone: a controller in `web/src/components/`, its unit
   and browser tests. Now, beside 2.
4. **Choices by `id`, agents by `agent`:** `answers.ts`, `sdk/answer.ts`, `domains/chat.ts`,
   `components/pending-calls.ts`, `views/chat.ts`, the fixture API, their tests. After 2 and `places`.
5. **The card** (6 to 9, 13): a new element, tag `sl-waiting-calls`, for `call-decisions.ts`, which goes;
   `views/chat.ts`, `answers.ts`, `app.css`, browser tests. The guards' successors come first. After 3,
   4.
6. **What happens meanwhile** (14 to 16): `answers.ts`, `views/chat.ts`, the card, their tests. After 5.
7. **The walk, captures, and documents** (17): `layouts.test.ts`, the screenshots, `docs/client.md`,
   `web/README.md`, the handbook's row; one approval outside, on the real service. After 6.

**Out of scope**
- `sdk/`, any migration, and the library's card. Sending a message twice safely.
- Reading a chat anew at each event of the bus. Text in a reason, over a reload.

**Door**

Two-way: nothing is released or stored anew. `agent` and `id` are additions to the wire.

## Progress

library: merged, and web-components v0.17.0 released
chats: merged (pull request 50); no pin was held, and the live tier passed on it (2026-12-30)
places: merged (pull request 51); air is at 1.69.0
approvals: slices 6/7, on `approvals-service` in `.agent/worktrees/approvals-service/`; 7 is
being built
- tried on the real service with the lab's models at cfca52c: a `start_subagent` outside its chat's context
  waited in the marked frame, one press started one sub-agent there, and the answer ended.
- decided without the architect: the service also refuses to approve a call whose `call_id` another call of
  its agent's turn has, though that one has run: the wrong call ran, as a test showed. A denial goes on.
- decided without the architect: text typed and not sent is kept, while the page is open, for each chat;
  T always leads to the list of all chats, as drawn, where the native code now goes to the last chat.
- to tell at the checkpoint: STANDARDS.md says "390px and 1280px", where 768px and both layouts now count;
  with scroll bars that take room, a chat's view ends 15px before other views.
- to tell at the checkpoint: at 390px the strip takes a further line or two from the chat.
item-details: its brief is drafted, in `.agent/state/briefs/item-details-draft.md`; nothing is built before
the second checkpoint
- to ask at the checkpoint: a file open here is deleted elsewhere. A, recommended: the person stays, and
  the content's place says so, with a way to its context. B: the app goes to the context, as natively.
- to tell at the checkpoint: I and Escape don't reach the app while the browser's PDF viewer has the focus.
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
- approvals: a sub-agent's waiting call says where it works.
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
- approvals: the service may also accept that every waiting call of one agent with the same `call_id` is
  denied, by `id` or by an interrupting message, so that the chat goes on (the architect, 2026-12-30).
- screens: at 768, the tree's names break inside words from four deep, beside "explicit". On a cold load
  of a deep path the side pane's head and tree move, and an item's viewer moves as its head arrives.
- screens: with Liberation Mono as the fixed font, six browser tests fail (`chat`, `panes`, `places-list`,
  `rules`), the cause unknown. CI's fonts, Liberation Sans over DejaVu Sans Mono, pass.
- approvals: "I actually like the 'A marked frame and a tag' variant": a red frame, and a tag beside
  the tool's name that says which context the call acts outside of (2026-12-30).
- item-details: Events shows the five steps alone (2026-12-30).
- screens: every list has the native client's row, "and we should align the lower level libraries with
  the updated component designs" (2026-12-30).
- library: its captures are shown at the second checkpoint. A correction then is a later version.
- library, for the client: `sl-call-decisions` is also the tag of the client's own card
  (`web/src/components/call-decisions.ts`), and two can't share a page: `approvals` renames its own,
  which draws the frame and the tag itself.
- screens: `sl-document-list` holds no buttons, so a failed upload's row stands on the library's row
  sheet. The arrows between rows are the client's as well.
- approvals: slot what stands under the thread, such as the waiting calls, before `showItem`: what comes
  frames later can scroll the turn out of view when it is near the end.
- approvals: a message that ends the wait has to be sent as an interrupting one, or the service queues
  it (`docs/chat.md`); today's client sends a plain one.
- approvals: the half second needs no shadow root: `scrollIntoView` on the slotted card scrolls the
  thread, and an `IntersectionObserver` sees what clips it.
- item-details: why a file failed stands above the steps, since the timeline can't be scrolled to it.
  Try early whether I and Escape reach the app while the focus is in the browser's PDF viewer.
- item-details: the service gives no page count. In the drawings the wheel doesn't scroll a long text,
  since the viewer's region and the view's both contain it: check the real item view for the same. A step
  done in part is `incomplete`.
- goal: after `approvals`, one of the two `allChats` gets another name (`web/src/all-chats.ts`,
  `web/src/views/context-tabs.ts`); `StoredFlag` and `StoredChoice` do nearly the same.
- screens: in `places`, in a window 480px tall, the strip of unsent messages moves 15px as a chat arrives.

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
