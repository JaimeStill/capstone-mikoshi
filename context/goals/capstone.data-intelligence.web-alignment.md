# goal · capstone.data-intelligence.web-alignment

- **State:** building
- **Task:** drawings
- **Branch:** none

## Tasks

1. [ ] drawings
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

## Progress

drawings: planning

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
- approvals: open for the architect, at the first checkpoint: whether the service also names each
  waiting call's agent, and takes decisions by the interaction's `id` with `call_id` still accepted.
  It is service code, which the goal brief leaves out.

## Pending edits

- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose trimming `narrow-layout` by
  what `screens` has built.
