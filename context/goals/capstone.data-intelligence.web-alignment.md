# goal · capstone.data-intelligence.web-alignment

- **State:** building
- **Task:** none: checkpoint 2 is being prepared
- **Branch:** none

## Tasks

1. [x] drawings
2. [x] library
3. [x] chats
4. [x] places
5. [x] approvals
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

## Progress

library: merged, and web-components v0.17.0 released
chats: merged (pull request 50); no pin was held, and the live tier passed on it (2026-12-30)
places: merged (pull request 51); air is at 1.69.0
approvals: merged (pull request 52); tried on the real service with the lab's models at cfca52c: one press
started one sub-agent outside its chat's context, and the answer ended
- decided without the architect: the service also refuses to approve a call whose `call_id` another call of
  its agent's turn has, though that one has run: the wrong call ran, as a test showed. A denial goes on.
- decided without the architect: text typed and not sent is kept, while the page is open, for each chat;
  T always leads to the list of all chats, as drawn, where the native code now goes to the last chat.
- to tell at the checkpoint: STANDARDS.md says "390px and 1280px", where 768px and both layouts now count;
  with scroll bars that take room, a chat's view ends 15px before other views.
- to tell at the checkpoint: at 390px the strip takes a further line or two from the chat, and an agent's name
  of 200 characters leaves the thread about 150px high.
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
- screens: at 768, the tree's names break inside words from four deep, beside "explicit". On a cold load
  of a deep path the side pane's head and tree move, and an item's viewer moves as its head arrives.
- screens: with Liberation Mono as the fixed font, six browser tests fail (`chat`, `panes`, `places-list`,
  `rules`), the cause unknown. CI's fonts, Liberation Sans over DejaVu Sans Mono, pass.
- item-details: Events shows the five steps alone (2026-12-30).
- screens: every list has the native client's row, "and we should align the lower level libraries with
  the updated component designs" (2026-12-30).
- library: its captures are shown at the second checkpoint. A correction then is a later version.
- screens: `sl-document-list` holds no buttons, so a failed upload's row stands on the library's row
  sheet. The arrows between rows are the client's as well.
- screens: slot what stands under the thread, such as the waiting calls, before `showItem`: what comes
  frames later can scroll the turn out of view when it is near the end.
- item-details: why a file failed stands above the steps, since the timeline can't be scrolled to it.
  Try early whether I and Escape reach the app while the focus is in the browser's PDF viewer.
- item-details: the service gives no page count. In the drawings the wheel doesn't scroll a long text,
  since the viewer's region and the view's both contain it: check the real item view for the same. A step
  done in part is `incomplete`.
- screens: one of the two `allChats` gets another name (`web/src/all-chats.ts`,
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
- coordinator · roadmap/capstone.data-intelligence.mikoshi.toml: propose a field in the problem that names
  the call that can't be approved: the client finds it by the words "can't be approved" in the detail
  (`barredBy`, `web/src/answers.ts`), so a rewording would break it.
