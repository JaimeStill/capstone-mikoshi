# Client

The client is the browser app in [`web/`](../web/README.md), which the service embeds and serves
at `/`. This page is its design: the layout every view shares, the routes, how the selected
context reaches each view, which client task fills each view, and how the presentation walks the
demo dataset through them. Every view and pane holds a placeholder until its client task replaces
it, and each client task keeps the [table of views](#the-views) current. The client's
[README](../web/README.md) says how it is built, served, and checked.

## The layout

The page has four parts ([`web/src/page.ts`](../web/src/page.ts)): the header, a strip of links to
its two areas, the side pane, and the main pane, which holds the view the address names. Where they
stand, and whether the strip shows, is set by [the layout](#the-two-layouts) a person chooses in
Settings.

- **The header** is one row at every width: the Contexts (C) button, the title, which leads to the
  root context, the search field (/), and the Upload (U), Notices (N), Signals (F), Help (?), and
  Settings (S) buttons. Upload, Help, and Settings open their dialogs, and Signals opens [the
  signal-flow view](#the-signal-flow-view). In a text field each key is text.
- **As room goes**, the header takes the first form that fits, by what the page measures, so in any
  font and at any text size ([`web/src/header-fit.ts`](../web/src/header-fit.ts)). First the caps of
  the keys go. Then the search becomes a button, whose field takes the row until it is left. Then
  Signals and Help, Settings, and Upload, in that order, go into a menu, and at the last the title
  is cut. The keys work in every form, and the focus goes to what stands for the part that went.
- **Help** lists the app's keys in the header's order, then T, which opens [the list of all
  chats](#the-list-of-all-chats) from any view, and, while an item shows, I, which shows and hides
  [its details](#the-item-view). Under them it lists the keys of the controls, such as the arrows in
  a list ([`web/src/help.ts`](../web/src/help.ts)).
- **The search field** is a `role="search"` form between the title and the actions
  ([`web/src/header-search.ts`](../web/src/header-search.ts)). Its placeholder names the selected
  context's path, as "Search share/psyops", or says "Search" alone while the path is read or when it
  can't be. `/` focuses the field, unless the focus is already in a text field. Escape leaves the
  field and keeps its text. Enter searches the selected context ([The search
  view](#the-search-view)); a blank query does nothing.
- **The Notices button** opens the notices popover. It lists the page's notices as rows, each a
  link, which are [one stop of Tab](#the-lists), and scrolls where they are more than the window
  holds; following a link closes it and navigates. While there are none it says "No notices." While
  notices are held, their count sits over the button's corner, "99+" above 99, taking no room, and
  the button's name says how many ("Notices, 2"). The notices belong to the page, not a view:
  [`web/src/notices.ts`](../web/src/notices.ts) keeps one notices service
  ([`web/src/sdk/notices.ts`](../web/src/sdk/notices.ts)), a keyed set of `{key, text, href}`, for
  the page's life. The page's one polite live region (`role="status"`) says each newly set notice
  once; a notice set again under its key replaces it unannounced. The chat views set one notice per
  session while a decision waits ([A session's view](#a-sessions-view)), and one per message that
  wasn't sent ([Messages that weren't sent](#messages-that-werent-sent)).
- **The strip** is two links, Contexts and Chats, each an icon over its name. The link of the area
  the address is in is marked, and leads to the area's start: the selected context's view, or the
  list of all chats. The other link leads to where the person last was in its area, the query
  included, or else to its start ([`web/src/areas.ts`](../web/src/areas.ts)), and never to a
  context, a chat, or an item deleted in this page. A reload forgets where the person was.
  `/signals` is in neither area.
- **The side pane** is web-components' `sl-drawer`, labelled Contexts and `frameless`: docked, it
  draws no frame and no visible heading, though the heading still names it for assistive technology;
  the modal drawer keeps both. It holds [the context tree](#the-context-tree) alone. At 48rem and
  wider the side pane is docked beside the main pane. Below 48rem it is a modal drawer, which opens
  with focus on the tree's current row, through `sl-drawer`'s `initial-focus`, and which Escape
  closes. In `places`, while a chat or the list of all chats is open, the docked side pane holds
  [the list of all chats](#the-list-of-all-chats) in the tree's place.
- **The Contexts button**, or C, sends the invoker command `--toggle`, which
  [`web/src/side-pane.ts`](../web/src/side-pane.ts) answers. When the side pane is docked, the
  command collapses it, and the main pane takes its width, or shows it again; below 48rem, the
  command opens the drawer. The collapsed state persists per browser in `localStorage` through a
  stored choice ([`web/src/sdk/stored-choice.ts`](../web/src/sdk/stored-choice.ts)), which guards
  every access: a storage that throws leaves the button working, though the choice isn't kept. The
  page module applies the stored state before first paint. The button's `aria-expanded` says whether
  the side pane shows, docked or as the open drawer. Only below 48rem does the button carry
  `aria-haspopup="dialog"`. While the docked side pane holds the list of all chats, the button leads
  to the tree instead, where the person last was among the contexts, and shows a collapsed side pane
  again.
- **The main pane** is `<main>`, the router's outlet. It spans the full width inside its own
  padding, not the 80ch reading column, so a tree, a thread, or a timeline has the room.

The app fills the viewport, and neither the page nor the main pane scrolls. Each view, and the side
pane, is a column of fixed rows held to its pane's height, web-foundation's `.fixed-rows`, around
its regions, each a `.scroll-frame` that scrolls inside. The regions share the height the rows leave
equally, but in a chat view, whose parts give way in an order of their own ([How a chat view gives
way](#how-a-chat-view-gives-way)). The side pane's one region is its tree, or the rows of the list
of all chats, and the header stays in place. The header and the panes meet the viewport's edges, and
the docked side pane meets the header and the main pane with no gap, only a hairline in the border
color under the header and between the panes. Inside them, `--page-gutter`, `--space-xs` below 48rem
and `--space-s` at 48rem and wider, pads the header's inline ends and the main pane, so a view's
content never touches the pane's edge. The header's padding and the space between its items are
small, so the panes take the room.

A list keeps its height: a context's files and a search's results ten lines, and the list of all
chats four of its rows' lines. Where a long path or a low window leaves less, the view scrolls.

Each dialog is web-foundation's dialog column: a fixed header with its heading and Close button, a
body that scrolls, and, in a dialog with actions, a fixed row of them. Each opens with focus on its
first control that edits or chooses, such as a field, the chosen radio, or a tree's current row,
else on its heading, never on its Close button, whose hint would then show. The client has eighteen
dialogs: Help, Settings, Upload, New context, Rename, Move, Delete, Tool rules, a query context's
filter, a session's Citations, Answers, Rename, and Delete, the list of all chats' Choose a context,
a search's Filters, the signal-flow view's Events, an item's Delete, `item-delete`, and an item's
details where there is no room beside its content. Filters opens on its first condition's field
select, or on Add condition when it holds none; the details open on the tab last chosen; and the
signal-flow view's Events and an item's and a session's Delete open on their heading.

Settings begins with the row Layout, a radio for each layout, on the chosen one of which it opens.
Under it is web-components' `sl-settings`: the theme's five rows, Color, Scheme, Space, Type,
and Code lines, beside a preview, then the keyboard settings. A choice in any row applies to the
page and is stored at once, with no Save. Code lines is wrap, the default, or scroll: how a code
block shows a line longer than its box. Wrapped, the line breaks inside the box; scrolled, it stays
whole and the block scrolls sideways in its own box. Either way nothing else scrolls sideways. The
chat thread's code blocks follow it, and so do two of the client's own: an extraction's schema in
its origin ([The item view](#the-item-view)) and a call's arguments in the decisions
([A session's view](#a-sessions-view)).

The client's accent is each palette's cyan, not web-foundation's default magenta:
[`web/src/app.css`](../web/src/app.css) sets web-foundation's `--color-accent` hook, which marks
what is current, active, or in progress, to `--cyan` on the root, and the hook inherits into every
component's shadow root. The accent marks the current tab, the strip's current link, the notices
count, an interrupting queued message, and the selected row of the context tree and of the list of
all chats.

Every view under a context has one head
([`web/src/views/context-head.ts`](../web/src/views/context-head.ts)). It has the context's path
where no open tree names the context: below 48rem, with the side pane collapsed, or beside the list
of all chats. In `standard` a tab row follows, with two tabs, Context and Chat, the current view's
marked `aria-current="page"`; an item's view and the search view mark neither. A context's own view
and its search have their actions in the same row. The heading of a context's own view is for a
screen reader alone, and takes the focus as the view opens.

The path is the context's path of names, such as `share/psyops`, read through `GET
/api/contexts/{id}/path` ([Contexts](contexts.md#the-http-api)); the root context's is "root". The
view is drawn once the path is known, so nothing moves for it. The page knows the path of every
context it has met: in a path it read, in the tree, in a row of the list of all chats, or as it
created, renamed, or moved it ([`web/src/context-paths.ts`](../web/src/context-paths.ts)). A view
under one is drawn at once, and its path read again for the next. Any other path is read first, for
a second at most ([What stands on the screen](#what-stands-on-the-screen)); one that can't be read,
or isn't by then, shows as the context's id, beside an open tree too.

### The lists

The files, the chats, a search's matches, the citations, the answers, the tool rules, and the
notices are all rows of web-components' `row`: the name, what marks it after the name, and the rest
quiet under them. A list whose rows open something is one stop of Tab. The arrows, Home, and End go
through its rows, and Enter and Space open the one that has the focus
([`web/src/components/row-keys.ts`](../web/src/components/row-keys.ts)). Answers and tool rules open
nothing, so Tab goes to their fields and buttons. In the place of its rows, a list says that it is
being read, that it is empty and what to do next, or why it couldn't be read, over Try again.

### The two layouts

The layouts are `standard`, the default, and `places`. One table,
[`web/src/arrangement.ts`](../web/src/arrangement.ts), says where each part stands in each layout,
at 48rem and wider and below it:

| | `standard` | `places` |
|---|---|---|
| At 48rem and wider | The header over the side pane and the main pane | The header over the strip, the side pane, and the main pane |
| Below 48rem | The header over the main pane | The header over the main pane, and the strip under it |
| The list of all chats | The view at its address | In the docked side pane while a chat or the list is open; below 48rem, the view at its address |
| A context's tabs, the link to all chats under them, and its own chats | Shown | Left out |

Every screen is written once: a view draws all its parts, and one sheet,
[`web/src/arrangement.css`](../web/src/arrangement.css), places or hides them as the table says, for
the layout that the root's `data-layout` names. What a layout leaves out is hidden from the eye, the
Tab key, and a screen reader. In `places`, a chat's path stands under its name, and a chat that
isn't begun yet has the heading New chat and a line that says what to do. The rows, the actions, and
the keys are the same in both.

Three tests in the browser tier hold the page to this. `layouts.test.ts` checks every cell of the
table. `walk.test.ts` opens every address in both layouts at 390, 768, and 1280px, and checks that
nothing shifts, scrolls sideways, or covers anything else. `walk-states.test.ts` does the same where
a view is empty, has failed, or is as long as it gets, and goes through its dialogs by the keyboard.

A choice applies at once and is stored per browser ([`web/src/layout.ts`](../web/src/layout.ts)).
The browser's other tabs follow it, and the page module sets it before first paint. When the storage
refuses it, it lasts while the page is open. Neither a layout nor a width draws a view anew, so the
following stay as they are over a change of either:

- **What a person wrote,** sent or not, and the decisions chosen; an answer runs on.
- **The place in a thread and in the list of all chats:** at the end, or at the line that was at the
  top ([`web/src/kept-place.ts`](../web/src/kept-place.ts)).
- **The list of all chats,** its words, context, and rows. There is one, which moves between the side
  pane and its view.
- **The focus,** while what holds it still stands. Otherwise it goes to the view's heading, and while a
  dialog is open it stays there ([`web/src/held-focus.ts`](../web/src/held-focus.ts)).

## Routes

web-app-sdk's router mounts each view in `<main>`. Its base is the document's `<base href>`, and
every link is relative to that base. The first view's module loads as it is visited, and the others,
all but the signal-flow view's, right after it.

| Path | View | Attributes |
|------|------|------------|
| `/` | The root context's view | `context`, the root's id |
| `/contexts/{context}` | A context's view | `context` |
| `/contexts/{context}/search` | The context's search | `context` |
| `/contexts/{context}/chat` | The context's own chat sessions | `context` |
| `/contexts/{context}/chat/{session}` | One chat session | `context`, `session` |
| `/contexts/{context}/items/{item}` | An item seen from the context | `context`, `item` |
| `/chats` | The list of all chats, of every context or of one and those beneath it | none |
| `/signals` | The signal-flow view, across every context | none |

Any other path shows the not-found view, "Nothing is at this place. It may have been deleted.", with
a link to the root context, and so does a path under a context that isn't there. A deep link or a
reload of any route mounts the same view. Contexts and items are addressed by id: `NewClient`
answers a last segment with an extension as an asset, never the shell.

### What stands on the screen

What stands on the screen is always what the address names, so nothing pressed acts on another
context or chat than the one shown ([`web/src/main.ts`](../web/src/main.ts)):

- **As a navigation commits**, the view before it goes, and what it listens for with it. The
  selection takes the new address's context, and the header's search field shows the new address's
  words.
- **When the next view can be drawn at once**, it is, with no empty frame between: where the page
  knows the context's path.
- **While the path is read**, the pane is empty, and says "Reading the context…" after 300 ms. Back
  before the view is drawn draws the view that was left again.
- **What was under way in the view that went** is kept as at any leaving: a message sent goes on, and
  one that wasn't sent is kept ([Messages that weren't sent](#messages-that-werent-sent)), as is
  what was typed ([Text that is typed and not sent](#text-that-is-typed-and-not-sent)).

A dialog of the page can stay open over Back. It acts on the context whose view held its button,
whichever is selected by then, and leaves the view under it alone. A chat's and an item's dialogs
close as their views go.

What another tab or another person did to a context shows at the next read of its path: as a dialog
opens on it, and as the page comes back into sight. A renamed or moved context then has its new path
everywhere. A deleted one leaves the tree, and the person stays where they were: its views and its
dialogs say "This context is gone: it was deleted.", its actions say why they can't be used, and
what is typed stays.

## The selection

The URL sets the selected context, and the views read it:

1. The router sets a route's params as the mounted view's attributes of the same name: `context`,
   `session`, and `item`. The root context is the nil UUID,
   `00000000-0000-0000-0000-000000000000`. The base route has no params, so the entry sets the
   root's id as the root view's `context` attribute on the router's `change` event, after the
   view mounts. A view that reads `context` when it connects finds none at the base: it falls
   back to the root, as the context view does, or observes the attribute.
2. As a navigation commits, and on the router's `change` event, the entry selects the address's
   context, the root at the base, in the selection store, [`web/src/selection.ts`](../web/src/selection.ts). The store
   lives outside the outlet, so it survives each navigation, and it dispatches `change` when the
   context differs.
3. The tree marks the selected context on the store's `change`. A view that spans every context,
   `/chats` or `/signals`, selects none, so the last context selected stays marked, or the root when
   none was.
4. Each navigation closes an open modal drawer, so following a link in it closes it.

Nothing else sets the selection. The context tree changes it by navigating to the chosen
context's view, so the URL stays the one source of the selected context.

## The context tree

The side pane's tree is `sl-context-tree`
([`web/src/components/context-tree.ts`](../web/src/components/context-tree.ts)), an element in
the components layer that fetches nothing. It takes the selected id and the nodes, each a
context's id, name, and kind, and whether the node may have children, is expanded, and has more
children than it holds. It sends `expand`, `collapse`, `select`, and `more` events, each carrying
a node's id. It renders its own rows, not `sl-entry` or Shoelace's `sl-tree`, so a move dialog
and a target picker can reuse it with nodes of their own.

- **The pattern.** It follows the WAI-ARIA tree pattern: a `tree` of `treeitem`s, each expanded
  node's children in a `group`, `aria-expanded` on each explicit context, `aria-selected` on the
  selected one, and a roving tabindex, one row in the Tab order. Each row shows the context's name,
  and a query context is marked "Query" after it; it has no children, so it doesn't expand.
- **The keys.** Up and Down move between the rows shown, and Home and End move to the first and
  last. Right expands a closed context or moves to an open one's first child. Left collapses an
  open context or moves to its parent. Enter or Space selects a context, or reads more on a "more"
  row. A click on a row's chevron expands or collapses the row, and a click on the rest of the row
  selects it.
- **The reads.** The app ([`web/src/context-tree.ts`](../web/src/context-tree.ts)) starts the tree
  at the root context, expanded. Expanding a context reads the first page of its children,
  `GET /api/contexts/{id}/children`, once. When more children follow, a "more" row ends the
  children shown, and choosing it reads the next page from the last page's cursor.
- **The selection.** Selecting a context navigates to its view. On each selection, the tree expands
  down to the selected context and marks it: the row is tinted in the accent, at web-foundation's
  `--tint` strength, with a bar of the accent at its start, and its text keeps its weight. It
  follows the context's path and reads further pages of an ancestor's children until the next
  context down shows, so a deep link or a reload opens the tree at the selected context. As the page
  loads, the tree comes into sight once it is open down to there, or after a second at most. A
  docked tree keeps the focus on the chosen row; the modal drawer closes, as on any navigation.

## The context actions

The view of a context offers New context, Rename, Move, Tool rules ([The Tool rules
dialog](#the-tool-rules-dialog)), and, a space apart, Delete, in the bar of its head
([`web/src/views/action-bar.ts`](../web/src/views/action-bar.ts)). In `standard` both of the
context's tabs have them, and in `places` its own view alone. They show with their words, else as
glyphs, each with a hint, as the room allows. None binds a key. One that can't be used stays and
says why: the root can't be renamed, moved, or deleted, and a query context has none beneath it.
Each opens a modal dialog ([`web/src/context-actions.ts`](../web/src/context-actions.ts)), which
names the context by its path, read again as it opens. New context and Rename open with focus on
their Name field, Move on its tree's current row, and Delete on its heading. The actions call the
contexts service ([Contexts](contexts.md#the-http-api)), and a refusal shows its problem in the
dialog, which stays open.

- **New context** creates an explicit or a query context under the selected explicit context. A
  query context's filter is written in `sl-filter-editor`
  ([`web/src/components/filter-editor.ts`](../web/src/components/filter-editor.ts)), whose
  conditions name the text fields `route` and `kind` and the number field `duration`. Each field
  offers only the operators its type allows, so `duration` has no `like`. A refused filter shows the
  server's problem and marks as refused each condition the problem's detail names as
  `filter[<index>]`. The created context's view opens, unless the person has gone elsewhere before
  the service answered.
- **Rename** gives the context another name.
- **Move** moves it under a parent picked in a tree of the dialog's own, read afresh each time it
  opens. The tree opens down to the context's place, and leaves out the context, with what is
  beneath it, and the query contexts.
- **Delete** counts first ([`web/src/context-deletion.ts`](../web/src/context-deletion.ts)): the
  contexts beneath, by the children read of each one down the tree, and the chats in all of them, by
  the total of `GET /api/sessions?context=`. The dialog says both, and Delete can't be pressed
  without them: a count that fails says why, over Count again. A press counts the chats again, then
  sends the contexts' number as `confirm`. If either number has changed, or the context was renamed
  or moved since, nothing is deleted, and the dialog asks with what it is now, its button still for
  half a second. The service checks the contexts' number alone, so a chat begun between the second
  count and the delete goes unsaid. Once the context is deleted, the parent's view opens, unless the
  selected context is outside it.

A sibling's name shows the server's 409. After each change, the tree's model places a context
created, renamed, or moved by name among its parent's children read so far, or leaves it to a later
page when its name sorts past them, and drops a deleted context with its subtree.

## The Tool rules dialog

Tool rules, offered on every context including the root, opens the Tool rules dialog
([`web/src/rules-dialog.ts`](../web/src/rules-dialog.ts)). Under the context's path, the dialog's
body holds `sl-tool-rules`
([`web/src/components/tool-rules.ts`](../web/src/components/tool-rules.ts)), a frame of its own that
lists the context's tool rules ([Chat](chat.md#tool-rules)), over the form that adds a rule. The
dialog's header and actions row stay in place while a long list scrolls. The dialog opens on the
form's Tool select.

- **The reads.** Each time it opens, the dialog reads `GET /api/tools` and the context's `GET
  /api/contexts/{id}/rules`, then the path of each context a rule's permission key names, once per
  context. It shows them together once all are read. A rule an "always allow" approval wrote shows
  the next time the dialog opens.
- **Its own rules.** The context's own rules list in the order they were added. Each shows its
  effect and tool, and, for a rule with an argument, the argument and its values. A rule keyed by
  its tool's permission key, `start_subagent`'s `target`, shows each target as its path, or as its
  id when the path can't be read. Each rule has a Remove glyph button. With none, the dialog says
  "No rules on this context."
- **Remove.** Remove deletes its rule at once, with no confirm step, through `DELETE
  /api/contexts/{id}/rules/{rule}`, and the dialog reads the rules again. The list stays in place
  during the read, and every Remove is disabled until it is done. A refused remove shows its problem
  in the dialog's alert, and the rule stays listed. When focus was on the removed rule's button, it
  moves to the Tool select.
- **Adding a rule.** The form takes a tool from a select of the tools `GET /api/tools` serves,
  24ch wide whatever its options say. Beside the select, a line says what the tool does with a
  call no rule decides, such as "Asks when no rule decides". The Allow, Ask, and Deny radios take
  the effect. For a tool with a permission key, `start_subagent`, the form shows the dialog's own
  tree browser, `sl-context-tree`, in a frame that shares the body's height with the rules, and
  names the target picked in it by its path once that is read. The rule names that one target:
  `argument` is the key and `values` the target's id. Add rule stays disabled until a target is
  picked. A rule for any other tool applies to the whole tool. Add rule, in the actions row, posts
  the rule to `POST /api/contexts/{id}/rules` and reads the rules again, and the form keeps what it
  holds; a refused add shows the server's problem in the alert and keeps the form. The form resets
  each time the dialog opens. A rule added here decides the agent's next tool call
  ([Chat](chat.md#tool-rules)).
- **Inherited rules.** The ancestors' rules follow, read-only, nearest first, each ancestor's
  under its path. Those paths are the prefixes of the selected context's path, which the dialog
  reads once. With none, the dialog says so.

A path in the dialog, as everywhere `sl-context-path` shows one, breaks after a `/`. A name longer
than the line starts a line of its own and breaks after a hyphen, and inside a word only where the
part between two hyphens is itself longer than the line.

## The context view

A context's view ([`web/src/views/context.ts`](../web/src/views/context.ts)), under [its
head](#the-layout), lists the files the context covers in `sl-pagination`, read through the items
service ([`web/src/domains/items.ts`](../web/src/domains/items.ts)) from `GET
/api/contexts/{id}/items` ([Items](items.md#reads-references-and-covered-items)): the items placed
in each explicit context of its subtree and the items each query context there selects, so a query
context's view lists what its filter selects. The rows scroll in the view's one region, the pager's
summary and controls in view. They cross the main pane from edge to edge, and what they hold lines
up with the view's heading.

- **A file's row** ([`web/src/views/file-rows.ts`](../web/src/views/file-rows.ts)) has the icon of
  its media type, its name, and under it its size, its type in words, such as "Word" or "Audio", or
  else its media type, its place, and the day it was added. A mark follows the name only while the
  file isn't wholly read: "Waiting to be read", "Being read", "Read in part", "Couldn't be read", or
  "Stopped".
- **The place** is the path, from the viewed context down, of the first context in the item's
  `contexts` that lies beneath it, as "in share/psyops". A file placed in the viewed context itself
  names none, and neither does one that is covered only through a query context's filter. The view
  reads each placement's path once, and shows a page once its places are read.
- **The pages.** The first page is read at the service's default size, in creation order. The pager
  offers the default size and 10, 20, 50, and 100. While another page is read, the rows shown stay.
- **Opening** a file navigates to its item view under the context,
  `/contexts/{context}/items/{item}`, the root's id as the context at the base.
- **With no files** there is no pager. The list says why, and offers Upload; a query context's
  offers its filter, in a dialog ([`web/src/filter-dialog.ts`](../web/src/filter-dialog.ts)).
- **Failed uploads** stand first, on the first page: how much was sent, why it failed, Try again,
  and Leave it out. Try again goes on from what the service has. After a reload the page no longer
  has the file, so it asks for it, and takes none of another name or size. Leave it out forgets the
  upload and deletes it on the service, but never an item that it made.
- **A failed upload that arrives** moves no row that a person points at, that has the focus, or that
  a scrolled list shows. While one is out of sight, a button at the end of the pager's summary leads
  to it. When a row goes, the focus goes to the nearest failed upload's row, never to its buttons,
  so a key held down does nothing to the next one.

## The Upload dialog

The header's Upload button, or U, opens the Upload dialog
([`web/src/upload-dialog.ts`](../web/src/upload-dialog.ts)), where web-components'
`sl-upload-dropzone` uploads files into a target context
([`web/src/uploads.ts`](../web/src/uploads.ts)).

- **The target** is the context of the view the dialog is opened from, or the root for a query
  context. The dialog has the place for files first, then the target's path, and under it an
  `sl-context-tree` of explicit contexts, in which another can be picked; it opens with focus on the
  target's row. Files go into the target that shows as they are put in. While the target's path
  isn't known, the dialog takes no file; when it can't be read, a note says so, and pressing the row
  again reads it again.
- **Uploading.** Each file dropped or picked is created and sent through web-app-sdk's
  `./upload.js` uploader as a resumable upload under `/api/uploads`
  ([Items](items.md#uploads-and-files)). Its row shows the bytes sent and a cancel button, which
  aborts the upload's request and deletes the upload on the server. The completing response names
  the file item the upload created, or the existing file item of the same content and name
  ([Items](items.md#uploads-and-files)). The app reads whether that item is placed in the context
  with `GET /api/contexts/{id}/items/{item}` and places it with a `PUT` on the same path when it
  isn't; a context view showing that context then reads its page again. The config's
  `uploadChunkSize`, when given, caps each append below the server's `max_append_size`. The
  uploads belong to the page, not the dialog, so closing the dialog leaves them running.
- **Already in this context.** A file whose item is already placed in the target isn't placed
  again. Its row shows done, as nothing failed, and the dialog's status line under the dropzone,
  `role="status"`, says "<name> is already in this context", since the dropzone shows a message
  only on a failed row. The same file uploaded into another context is placed there and its row
  shows done.
- **Resuming.** The stored queue ([`web/src/sdk/upload-queue.ts`](../web/src/sdk/upload-queue.ts))
  keeps each unfinished upload in `sessionStorage`: its location, its file's name and size, its
  context, and, once completed, its item, never the file's bytes. Every read and write is guarded,
  so a storage that throws leaves uploads working, though not resumable. When a context's view
  opens, or it becomes the dialog's target, its stored uploads that completed are placed, and the
  others are listed as waiting for their file. A file given again with a waiting upload's name and
  size, in the dialog or by [Try again](#the-context-view), resumes it with the uploader's `open`,
  from the server's offset. The server checks the whole file against the creation's `Repr-Digest`,
  so a different file fails with the server's problem. A 4xx refusal drops the upload from the
  queue; a failure with no response or a 5xx keeps it, to resume.

## The item view

An item's view ([`web/src/views/item.ts`](../web/src/views/item.ts)), under its context's path
and tab row with no tab current, shows one item read through the items service from
`GET /api/items/{id}` ([Items](items.md#reads-references-and-covered-items)). Its name is the
heading of a bar with Download, Details, and, apart, Delete. Under the bar a line says how far the
item has been read, unless it has been read whole, and under that is the content. The content alone
scrolls, in the height that is left. What stands over it takes half the view at most, and scrolls
past that.

- **Download.** The browser saves the content under the item's name.
- **How far it has been read.** The line is there when the item's first read finds it not wholly
  read. It then stays until the person leaves the item, and its words change in place, each state
  announced once. The state is that of the item's latest run. The service's record of the runs,
  `GET /api/items/{id}/ingest` ([Ingest](ingest.md#what-happened-to-an-item)), gives it, together
  with the item's events, read from the stream's start through the relay's item scope,
  `GET /api/events?item=<id>` ([Events](events.md#an-items-read)). Until that record is read, the
  item's own read gives it, but for an end that the events tell, which is believed and has the
  record read again.
- **A run that ended early** has two buttons beside the line. See why opens Events in the details,
  with the focus on the reason. Process again calls `POST /api/items/{id}/ingest/retry`
  ([Ingest](ingest.md#retry)), once at a time; the steps begin anew, and the focus goes to the line.
  After a refusal the client reads the record again, and shows the refusal under the line unless the
  record says that a run goes on, as when another tab was first.
- **Delete** opens the `item-delete` dialog on its heading. The dialog asks to delete the item by its
  name, "Delete notes.md?", says how many contexts lose the item when it is placed in any, and offers
  a red Delete. That calls `DELETE /api/items/{id}` ([Items](items.md#deleting-an-item)), closes the
  dialog, and navigates to the view of the context the item was seen from, replacing the item view's
  history entry, so Back doesn't reopen the deleted item; the context's list reads again without it.
  A refusal shows its problem in the dialog, which stays open. Delete binds no key, and an ingest in
  flight runs on.
- **Deleted elsewhere.** When the item's events, or a 404 to a request for it, say that the item was
  deleted, "This file is gone: it was deleted." stands in its content's place, with a link to its
  context. Of the item only the name stays, and its actions say why they can't be used. When nothing
  is found at an address whose item this page never read, the view says "Nothing is at this place.
  It may have been deleted." instead, with the same link. When its context is deleted meanwhile, the
  item stays, and a line under the bar says so, with a link to the root context.
- **The content.** web-components' `sl-artifact-viewer` shows the item's bytes, read
  from `GET /api/items/{id}/content` as text or as a Blob, whichever the viewer's `viewOf` asks
  for the media type. Markdown renders, JSON is formatted, and other text shows as it is. Audio,
  video, an image, and a PDF show natively from the Blob. A type the viewer doesn't know, such as a
  Word document, shows as text when its bytes are text, and otherwise as a note with a link that
  downloads it.
- **The states.** Until the item is read, only the path and the tab row show, with "Reading the
  file…" in the content's place, so nothing moves as the item arrives. The viewer then says that the
  content is being read. A failed read of either, but for a 404 to the item's, shows the viewer's
  error state with the problem.
- **The details** ([`web/src/views/item-details.ts`](../web/src/views/item-details.ts)) are closed at
  first. Details and I show and hide them, and Close and Escape close them. The browser's PDF viewer
  keeps every key while it has the focus, so there only the buttons work.
  - *Where they stand.* They stand beside the content, 19em wide, where the view itself is at least
    51em wide and 24em high, which leaves the content 32em. Elsewhere they are a dialog over the
    view: a drawer at the inline end, or the whole of a window under 27em wide. When the room beside
    the content goes, they close until it is back; when it comes, an open dialog moves there. None of
    this draws the content anew, and a text keeps the line at its top.
  - *How long they stay.* Beside the content they stay open from item to item, on the tab last
    chosen, until the page is loaded again. The dialog closes when the person leaves the item.
  - *The focus.* Opening them beside the content leaves the focus where it was. The dialog takes it to
    the chosen tab and keeps it inside. On closing, a focus that was inside returns to what opened
    them, or to Details.
  - *Metadata* lists what is known of the item: its kind, its type where it isn't a file, its size,
    when it was added, its status, its length, its picture size, and the paths of its contexts, 20 at
    most. What is known late has its room held or stands last, so nothing that shows moves. As a run
    ends the client reads the item again, as only then the service knows a length.
  - *Events* shows the five steps of the latest run
    ([`web/src/domains/stages.ts`](../web/src/domains/stages.ts)) in web-components'
    `sl-stage-timeline`: Uploaded, or Added for an item that isn't a file, Queued, Processing,
    Batches committed, and Ingested. Over them it says how the run stands: that it goes on, when the
    content was processed and in how long, or why the run ended early. It also says when the record
    lacks a time, and when the content was read before the item was added.
  - *What moves the steps.* While a run goes on, the item's events do, and the client reads the record
    again when they are ahead of it. Once the run has ended, the record alone counts. Until the
    record is first read, Events says that it is being read, and after 10 seconds offers Try again.
    When the events are no longer heard, or the record can't be read, Events says so too, and Try
    again, which says while it does, tries both.
  - *What keeps the steps still.* From the time a run goes on, the text over the steps and
    Processing's note each keep one height, so that no step moves as the run ends. A longer text
    scrolls in its place, where Tab reaches it.
- **The origin.** An analysis's view adds its origin ([Items](items.md#analyses)) in
  `sl-analysis-origin` ([`web/src/components/analysis-origin.ts`](../web/src/components/analysis-origin.ts)),
  an element that fetches nothing. The origin's kind is a saved answer, an extraction, or a bound
  analysis, which the element tells apart by the fields only that kind keeps. It lists the kind
  and the fields the kind keeps:
  - the context, and a bound analysis's target context;
  - the session, a saved answer's turn, and a bound analysis's sub-agent session;
  - the served model;
  - a saved answer's messages, an extraction's instruction and schema, or a bound analysis's
    instruction, the schema as indented JSON whose long lines follow Code lines;
  - the system prompt, collapsed;
  - a bound analysis's approval, or that a stored rule allowed it;
  - the analysis it continues;
  - each citation's handle with its occurrences, each naming the cited item, the source's kind,
    the chunk's key, and the span.
- **The links.** Each context in the origin links to its view, labelled by its path once read.
  Each cited or continued item links to its item view, labelled by its name once read, under the
  context the citations were resolved in: a bound analysis's target context, or any other
  analysis's context. A label whose read fails shows the id.
- **The height.** An analysis and its origin share the height equally, and each scrolls by itself.

## The search view

`/contexts/{context}/search` ([`web/src/views/search.ts`](../web/src/views/search.ts)) searches the
context's subtree ([Search](search.md)) for the URL's `q`, narrowed by the URL's filters, each a
`field[op]=value` parameter as the API takes it. [The head](#the-layout) has Filters in its bar, the
count of the applied filters over the button's corner. Under it a line sums up the filters, where
there are any, such as `route eq audio · created_at ge 2026-01-01 00:00`, a time shown in local
time. The view's one region is web-components' `sl-search-results`, whose matches scroll inside it.
At the foot, a line says why a search went by words alone. Both lines are cut with an ellipsis and
hold the whole text in their `title`. The view's logic is in
[`web/src/domains/search.ts`](../web/src/domains/search.ts).

- **Searching.** On the search view, a query from the header's search field keeps the applied
  filters; from any other view, it opens `/contexts/{context}/search?q=…` with no filters. Each
  submitted query and each Apply in the Filters dialog adds a history entry, so Back returns to the
  previous search. The view reads the URL again on each history change, abandoning a read still
  running. With no `q`, it sends no request and `sl-search-results` shows its prompt; the Filters
  button stays enabled. A search sends `q` and the filters to `GET /api/contexts/{id}/search` at the
  service's default size.
- **The matches.** Each hit becomes one match per distinct item it occurs in. The match's id is
  `<text_sha256>/<item_id>`, and its field is `content`. Its name is the item's name: the view reads
  each distinct item once (`GET /api/items/{id}`), names an item whose read fails, or takes over ten
  seconds, by its id, takes the icon from the item's media type, and shows the matches once the
  items are read. Its snippet is about 200 characters of the hit's text, whitespace collapsed,
  around the query's first occurrence, found case-insensitively, or from the text's start when the
  query doesn't occur. The snippet is cut at word edges, with an ellipsis at each cut end. Opening a
  match opens its item's view under the context.
- **Lexical only.** When the semantic ranking didn't run, the line at the foot names why, in one
  plain phrase per reason code, such as "Lexical only: no embedding endpoint". It is known only from
  the answer, and there it moves nothing.
- **Where nothing is found**, one step stands in the rows' place: Clear the filters, where there are
  any; else Search all contexts, with where was searched; at the root, a word of advice.
- **Refusals.** A failed search shows its problem's detail, what was searched for and where, and Try
  again. When the Filters dialog next opens, it marks refused each condition the problem names, as
  `field[op]` or as `filter[<i>]`.
- **The Filters dialog.** The Filters button opens the dialog, web-foundation's dialog column. Its
  body holds an `sl-filter-editor` over the search's fields, loaded from the URL's filters, and its
  fixed action row holds Apply. Apply writes the conditions into the URL and keeps `q`; two `in`
  conditions on one field join into one parameter. Apply is refused while a condition lacks its
  value or repeats another's field and operator, `in` aside, and the editor marks that condition
  with its reason. Closing without Apply changes nothing.

The editor offers only the operators that narrow each field:

| Field | Operators | Value |
|-------|-----------|-------|
| `type` | `eq`, `ne`, `in` | A select of `file`, `record`, and `analysis`; `in` takes checkboxes |
| `source` | `eq`, `ne`, `in` | A select of `output`, `metadata`, `vision`, and `transcript`; `in` takes checkboxes |
| `route` | `eq`, `ne`, `like`, `in` | Free text; a single value suggests docproc's eleven routes |
| `kind` | `eq`, `ne`, `like`, `in`, `null`, `notnull` | Free text |
| `duration` | `eq`, `ne`, `gt`, `ge`, `lt`, `le`, `in`, `null`, `notnull` | A number |
| `created_at` | `gt`, `ge`, `lt`, `le` | A date and time in the browser's zone, sent as a UTC RFC 3339 instant and shown back in local time ([`web/src/components/local-time.ts`](../web/src/components/local-time.ts)) |

The other fields take `in`'s list as comma-separated text, and `null` and `notnull` take no
value. The New context dialog's query-context filter keeps its fields and operators
([The context actions](#the-context-actions)).

### Gaps in the search view

- The view reads one set of hits at the service's default size, with no paging.
- For `mikoshi-web-graduation`: `SearchMatch` (`id`, `name`, `field` `name` or `content`,
  `snippet`) doesn't fit a hit, a distinct chunk text with its in-scope occurrences
  ([Search](search.md#hits)), so a match carries no source kind or score.
- For `mikoshi-web-graduation`: `sl-search-results` marks the whole query in a snippet as one
  phrase, not each of its words.

## The chat views

A context has two chat views, its chat sessions and one session
([`web/src/views/chat.ts`](../web/src/views/chat.ts)). Each has the context's path and, in
`standard`, the tab row with Chat current, and reads the chat service ([Chat](chat.md)) through
[`web/src/domains/chat.ts`](../web/src/domains/chat.ts). A third view lists the chats of every
context. What a person reads calls each session a chat; the API, the routes, and this page call it a
session.

### How a chat view gives way

A chat view's composer stays at the main pane's foot. The messages that weren't sent stand directly
over it, and the view's other rows over those, and none covers another. When a long draft, unsent
messages, or a short window leaves too little room, the parts over the composer shrink in this
order:

1. The thread, or a context's own chats, down to four lines.
2. The messages that weren't sent, at most half the view tall, down to the first lines of one. They
   scroll, so each message's buttons are there.
3. The rows over them scroll together.

### The list of all chats

`/chats` ([`web/src/views/chats.ts`](../web/src/views/chats.ts)) lists every context's sessions, the
latest active first. T opens it from any view, as do the strip's Chats link in `places` and the All
chats link in a context's Chat tab in `standard`. `sl-chat-list`
([`web/src/components/chat-list.ts`](../web/src/components/chat-list.ts)) holds a fixed head over
one region. The element fetches nothing and knows no address: it takes what it shows and fires an
event for each press.

The page has one such list ([`web/src/all-chats.ts`](../web/src/all-chats.ts)), which reads the
sessions and answers the presses. The view at `/chats` takes it under its heading, unless it stands
in the side pane, where the view says "Choose a chat from the list, or start a new one." In `places`
the list is kept between visits: opening a chat from the side pane changes none of its words,
context, pages, scroll, or focus, and the strip and T lead back to `/chats` with the same words and
context. In `standard` each visit starts a new list from the address.

- **The rows.** Each is web-components' row: the session's name, or "Chat of" and its time while it
  has none; "Waiting for you" where a decision waits; its context's path; and when it was last
  active, the time on the same day and the date before. A press opens the session's view. More chats
  reads the next page (`GET /api/sessions`, [Chat](chat.md#every-contexts-sessions)), and the focus
  goes on to the first row added. The open session's row is marked (`aria-current`), and so is what
  was said in the turn it was opened at.
- **What changes in this page.** The list shows a rename or a delete at once, and a new session or a
  sent message once it has read the sessions again, keeping the rows, the scroll, and the focus. A
  row's "Waiting for you" follows the session's answer.
- **The field.** It finds sessions by their names and their contexts' names once the typing has
  stopped for 150 ms. The rows found stay for 600 ms while newer words are looked for, so a quick
  answer moves nothing, and only the newest words' answer shows
  ([`web/src/sdk/chat-finder.ts`](../web/src/sdk/chat-finder.ts)).
- **What was said.** Under the sessions found by name, "Messages and answers" lists the turns in
  which the words were said, by a person or by the main agent, five at a time
  (`GET /api/sessions/said`, [Chat](chat.md#what-was-said)): the session's name, its context's path,
  when it was said, who said it, and a passage. The search costs the service more than the names do,
  so it waits 300 ms after the typing and asks only with a word of two characters or more. Its rows
  show once the names have answered the same words, so they move nothing over them.
- **The context.** Under the field stands the context that narrows the list, itself and those
  beneath it, chosen in the Choose a context dialog, and a button that goes back to all contexts.
- **The address.** At `/chats`, the words are its `q` and the context its `context`, so a reload and
  Back find them again. Beside an open chat they are the list's alone. Words replace the history's
  entry as they are typed, and a context adds one.
- **A press on something said** opens the session's view with the turn's number as `turn`
  ([A session's view](#a-sessions-view)).
- **New chat** opens [the chat sessions view](#the-chat-sessions-view) of the context that narrows
  the list, or else of the selected one, with the cursor in its field.
- **The keys.** Beside [every list's](#the-lists), the down arrow goes from the field to the rows
  and the up arrow from the first back to the field, where Enter opens the first row and Escape
  clears the words.
- **The states.** The list says in its place that it reads, that it has no sessions, that nothing was
  found, or why it couldn't be read, each with the next step. The search of what was said says there
  that its words are too short, that it took too long, or why it failed, and is tried again alone:
  either half stands when the other fails.

### The chat sessions view

`/contexts/{context}/chat` is where a chat begins. In `standard` it lists the context's own sessions
over the composer, the latest active first, in the rows of [the list of all
chats](#the-list-of-all-chats) without the path, `sl-chat-list` with `own`. The All chats link over
them opens that list. In `places` the heading New chat stands in their place. Only `GET
/api/sessions` says which sessions wait on a decision, so the view reads it for the context and
leaves out the sessions of the contexts beneath, up to the total of `GET
/api/contexts/{id}/sessions` (`ownSessions`,
[`web/src/domains/sessions.ts`](../web/src/domains/sessions.ts)); More chats reads on. Under the
list, `sl-composer`'s first message creates a session (`POST /api/contexts/{id}/sessions`), sends
the message, and opens the session's view, where the answer streams. When the person has gone
elsewhere before the session is made, they stay there, and the chat is in the lists. When no session
is made, the message stands over the composer ([Messages that weren't
sent](#messages-that-werent-sent)). The composer's keys are a session's composer's ([The composer's
keys](#the-composers-keys)).

### A session's view

`/contexts/{context}/chat/{session}` fills the main pane. In `standard` the path and tab row stand
over these rows; in `places` the path alone stands, under the name:

```
[the session's name]            [Citations] [Answers] [Rename]   [Delete]
[agent select]                                          [saved analysis]
[thread: the rest of the pane's height, scrolling in its frame
  [the agent shown's items]
  [decisions, in the thread's `after` slot: the agent's calls, while calls wait]]
[status bar: the answer's state                          the context's usage]
[alert, while it holds a problem]
[ended agent's note, while one shows]
[queued strip, while messages wait]
[messages that weren't sent, while there are any]
[composer: the field, the full width but the control]       [Send | Stop]
```

The thread takes the height the other rows leave ([How a chat view gives
way](#how-a-chat-view-gives-way)): its frame fills that height from the
first message on, its border whole, and its scrollbar runs the frame's full height inside the
border. The agent's decisions sit in the thread's `after` slot, inside the frame after the items,
so the calls waiting read as the thread's end and scroll with it. The thread follows its own end:
a message the person sent brings the frame there, an arriving answer, and the decisions as they
grow, are followed while the reader is at the end, and a reader who scrolled up keeps their place.
The queued strip is at most a quarter of the height over the composer and scrolls on its own.

The status bar sits directly under the thread's frame, `--space-3xs` from the rows on either side,
and is one line of the small type tall in every state. Until the session is read, only "Reading the
chat…" shows there, since a long name may move the bar as it comes. At its inline start, the status
line says "Answering…", "The answer stopped before it ended.", "The answer waits for your
decisions.", "Your message is queued until you decide.", "The calls no longer wait for you.", or
nothing; it cuts its text to the line with an ellipsis, and the polite region announces the whole
text. At its inline end, `.session-usage` is the slot that the `chat-usage` task
fills with the context's usage; it stays empty until then. The alert and the ended agent's note take
room only while they have something to say; the note sits with the composer it disables.

The citations and the answers to save open in modal dialogs from the heading, not below the
column. At 390px no part of the view, nor
of either dialog, reaches past the pane or the dialog sideways. The composer is padded by
web-foundation's `--focus-reach` on every side, so the focused field's outline shows whole. The
view's parts:

- **The heading.** The heading is the session's name, or "Chat of" and its time while it has none
  yet, and shows whole at any length. Beside it sit its actions
  ([`web/src/views/action-bar.ts`](../web/src/views/action-bar.ts)), in this order: Citations,
  Answers, Rename, and, a space apart, Delete. They show with their words, else as glyphs each
  with its hint, else with Rename and Delete in a More actions menu, whichever first leaves the
  name on two lines at most; a longer name has its own lines over them. The glyphs keep their size
  in any room. An action that can't be
  used stays and says why, in its hint, which a press shows too, or in the menu: Citations while
  the agent shown cites nothing, Answers while the main agent has no committed answer text or a
  sub-agent shows, Delete while an answer runs, and all four until the session is read. None binds
  a key. The heading, the toolbar, and the thread show once the session's first read ends, so
  nothing moves as the name arrives.
- **A chat that isn't there.** Where nothing is found at the address, the view says "Nothing is at
  this place. It may have been deleted." in place of the toolbar and the thread, with a link to the
  context's chats, or to the root context once the context is gone too. Nothing can be sent there.
- **A turn.** With `turn` in the address, the main agent's thread opens at that turn, not at its end,
  and a reload does too. When the session doesn't hold the turn, or while a sub-agent shows, the alert
  says so, the thread at its end. A message sent, or another agent chosen, drops the parameter.
- **Citations and Answers.** Each opens its dialog, and Escape or Close closes it. Citations opens
  with focus on its heading, and Answers on the first unsaved answer's name field, or on its
  heading when every answer is saved. Following a link in either dialog closes it and navigates.
- **Rename.** The `chat-rename` dialog opens on the session's name and gives it another (`PUT
  /api/contexts/{id}/sessions/{session}`). A name is one line of 1 to 200 characters, and the dialog
  says so of any other. The heading and the list of all chats take the new name at once.
- **Delete.** The `chat-delete` dialog ([`web/src/chat-deletion.ts`](../web/src/chat-deletion.ts))
  reads the session, then names it and what goes with it for good: the calls that wait in it, which
  will never run, the messages of it that weren't sent, and everything said in it and done by its
  sub-agents. The analyses saved from it stay. Delete can't be pressed until that shows, nor while
  an answer runs in this page. A press reads the session again, and when its name, its activity, its
  calls, or its unsent messages differ from what was shown, nothing is deleted and the dialog asks
  again. A refusal, such as the 409 of an answer running elsewhere, shows in the dialog and nothing
  goes. A delete (`DELETE /api/contexts/{id}/sessions/{session}`) clears the session's notices and
  opens its context's chat sessions view.
- **The thread.** A verbose `sl-chat-thread` shows the session's turns: the person's messages as
  Markdown with their line breaks kept, the answer as Markdown, and each tool call and output, the
  `history` tool's included, as a verbose item. A message the main agent took in place of an ended
  sub-agent reads as the person's message, as the read gives it. A message sent from the composer
  streams its answer after the turns, through web-app-sdk's `Client.stream`. The answer grows in
  place and shows as streaming until `done` ends it; an `error` shows its message in the alert.
- **Sub-agent results.** Each sub-agent's result shows in the main thread as the thread's result
  line, collapsed: "Sub-agent", its name, and its status (`shownItems`,
  [`web/src/domains/chat.ts`](../web/src/domains/chat.ts)). Opened, it links the analysis the
  sub-agent saved, when it saved one, to its item view under the sub-agent's target, labelled by
  the analysis's name once its read (`GET /api/items/{id}`) arrives, else "Analysis", then shows
  its content as Markdown, or its error. After a reload the line comes from the read's
  `subagent_result` items ([Chat](chat.md#the-read-of-results-and-redirects)). Live, the stream's
  `subagent_finished` adds it with its analysis, ahead of the main agent's message in progress;
  the event carries no content, so once the answer ends holding a result with neither content nor
  error, the view reads the session again and the line takes the read's.
- **The page's answers.** The page owns each answer, not the view. A session stream service
  ([`web/src/sdk/session-streams.ts`](../web/src/sdk/session-streams.ts)) holds each running
  answer, so the answer streams on while another view shows, and the session's view shows it
  still streaming when it mounts again.
- **Citations.** Before `sl-chat-thread` renders an answer, the view rewrites each `[hN]` it cites,
  and each handle of `[hN, hM]`, into a relative Markdown link to the item view of the handle's
  first occurrence under the session's context. A handle the citations don't hold stays plain text.
  In the Citations dialog, `sl-citations`
  ([`web/src/components/citations.ts`](../web/src/components/citations.ts)) has a row for every
  occurrence of each handle the agent shown's answers cite: the item, linked to its view and named
  by its read (`GET /api/items/{id}`), the handle, the source's kind, and the span. The rows show
  from the top down as their names are read, so none in sight moves. A placeholder after the list
  stands for a citation's walk to the source bytes, which `lineage` adds. The view takes the
  citations from the turns' `citations` when it reads the session, and from each main-agent
  `turn_committed`'s `citations` while the answer streams, so they show the same after a reload as
  live.
- **Interrupt, queue, and stop.** While the answer streams, the composer's keys ([The composer's
  keys](#the-composers-keys)) queue the composer's text plain or send it with `interrupt: true`. A
  202 reaches the client through `Client.stream` as a decode problem with status 202, which the
  client takes as queued. The message then shows in the queued strip directly above the composer,
  shown only while messages wait, an interrupting one marked and one sent to a sub-agent naming it,
  until the stream's `message_started` takes it into the thread, matched by its id, else by its
  text. After a reload, the read's `queued` messages show the same way. While the answer streams,
  the composer's control is Stop, and Stop and Escape abort the page's stream for the session.
  Escape does so only while no modal dialog or drawer is open: the view handles Escape in the
  composer, and binds it elsewhere through web-foundation's `keys.js`, which passes over bindings
  under a modal. The thread keeps what was committed. The messages the cancelled answer took that no
  committed turn holds show as queued, ahead of the rest, as Mikoshi keeps them. An answer that
  fails ends the same way, its problem in the alert. After either, the page reads the session for
  some seconds, until a read shows those messages, which the service has back once it has let the
  answer go. The view passes over a read that comes before that, so the messages stay in the strip.
- **Decisions.** When the answer ends with `interaction_required`, or the read's `pending` lists
  calls with no `decision`, `sl-waiting-calls`
  ([`web/src/components/waiting-calls.ts`](../web/src/components/waiting-calls.ts)) asks for a
  decision on each call at the end of its `agent`'s thread, in the thread's `after` slot. A call
  whose agent the chat doesn't list says "It can't be told which agent asks" and stands in the main
  agent's thread. Each call shows its tool, who asks, where it acts, and its arguments, indented,
  their long lines following Code lines, in a box of at most ten lines that scrolls.
  - **Where it acts.** A call acts in the context it targets, in that of the sub-agent it names, or
    else in that of the agent that asks. When that is neither the chat's context nor beneath it, the
    call has a red frame, a tag, "Acts outside", with the chat's path, and the place's path. While
    the place's path is being read, or when it can't be, the tag says "May act outside".
    The card waits for the paths before it first shows, but for 300 ms at most. A call shown before
    its path came keeps the room of a path five deep, so nothing moves when it arrives; a longer one
    scrolls there, in a frame with a scrollbar.
  - **Choosing.** "Always allow" and "Add a reason" come before Approve and Deny. "Always allow"
    says which rule it adds and to which context, and can't be ticked while that isn't known; the
    reason goes with a denial. One press decides a lone call. With several, in any agent's thread, a
    press is kept and can be changed. On the last call without a choice the buttons say "Approve and
    send all" and "Deny and send all", under a line that counts the choices they send, the approved
    calls that act outside, and the calls out of view. A footer counts the calls decided and links
    to each other agent whose calls wait. The page holds the choices
    ([`web/src/answers.ts`](../web/src/answers.ts)), so switching agents, views, or layouts keeps
    them.
  - **The half second.** Approve, Deny, and "Always allow" look disabled, and take no press, until
    they have stood whole in view and uncovered for half a second. The half second starts again when
    anything but the person's own scrolling, or their opening the reason, moves them, and when what
    a press would do changes. A press counts when it begins and ends on one button that is ready; a
    held key does nothing.
  - **Sending.** One request (`POST /api/contexts/{id}/sessions/{session}/decisions`) sends the
    decisions by each call's `id`, and the resumed answer streams once the service opens it. When
    the service refuses them, no answer comes, or the answer stops before they are saved, the view
    reads the chat again. The calls that still wait keep their choices, but the call pressed last is
    open again and says why, and each approved call that may have run says so. Only another press
    sends anything again.
  - **Decided elsewhere.** The view reads the session and the places' paths again when the page
    comes back into sight. A call that another tab decided keeps its room and says "This call no
    longer waits."
  - **A shared `call_id`.** A call whose `call_id` another call in its agent's turn has, waiting or
    already run, has Deny alone and says why ([Chat](chat.md#the-decisions)).
  - **While calls wait or an answer streams.** A message sent while calls wait is queued. While the
    answer streams, a sub-agent paused at a call (`subagent_paused`) shows that call in its thread,
    with "Decidable once the answer stops." in place of the buttons.
- **The decision notice.** A session whose calls wait on decisions has a notice among the page's
  notices ([The layout](#the-layout)), keyed by the session. The notice names the calls and quotes
  the session's first message, cut at 60 characters. For one call, it names the tool and whose call
  it is, the main agent, the sub-agent by name, or "a sub-agent" while its name is unknown:
  "start_subagent (main agent) waits for a decision, in “Hello?”". For several, it says how many and
  names every call's tool and caller, the calls of one tool and caller once with their count: "3
  calls wait for decisions: search ×2 (main agent), extract (Tape sweep), in “…”". With no message
  said, it ends ", in a chat". The page's polite live region announces the same text. The
  page's answers set it when an answer ends with `interaction_required`, whichever view shows, and
  the session's view sets it when its read finds calls undecided. It links to the session's view,
  showing the main agent while one of the calls is the main agent's, and otherwise the sub-agent of
  the first call, by `?agent=`. It clears once the session's answer, or its read, holds no call
  waiting, as a resumed answer does from its start.
- **The agent select.** A native `<select>` at the toolbar's start, labelled "Agent" and always
  shown, has an option for the main agent, "Main agent", the only one until a sub-agent starts, then
  one for each sub-agent naming it, its target's path, and its status ("psyops-brief.md ·
  share/psyops · finished"), an agent with a decision waiting marked " · decision waiting" at the
  end (`agentOption`, [`web/src/domains/chat.ts`](../web/src/domains/chat.ts)). The view changes the
  options in place as events arrive, so the agent chosen and the select's focus stay; the browser's
  own select narrows to the toolbar at 390px, cutting long option text short. The
  view learns the sub-agents from the stream's `subagent_started`, `subagent_paused`,
  `subagent_finished`, and `message_redirected`, or from the read's `children`. The view shows one
  agent's thread at a time and keeps the agent shown in the `agent` query parameter, so a reload
  shows it again. While the answer streams, the view builds a sub-agent's thread from its tagged
  `message_started`, `text_delta`, `tool_call`, `tool_result`, and `turn_committed`, starting with
  its start call's instruction. Otherwise the view reads the sub-agent's transcript (`GET
  /api/contexts/{id}/sessions/{session}/children/{child}`), and reads it again once the answer ends.
  A sub-agent's `[hN]` marks, its citations, and its saved analysis (`item_id`) link to item views
  under its target. The composer sends to the agent shown, a sub-agent's id as the message's `to`,
  and a queued message sent to a sub-agent names it. While the sub-agent shown has finished,
  stopped, or failed, the composer is disabled, with a note that it has ended.
- **Saving an answer.** In the Answers dialog, `sl-answer-saves`
  ([`web/src/components/answer-saves.ts`](../web/src/components/answer-saves.ts)) lists each turn
  the main agent committed with answer text, leaving out a turn still streaming and a sub-agent's.
  Each shows as a two-line plain-text preview, its Markdown's marks dropped and a table's cells as
  words (`plainText`, [`web/src/components/plain-text.ts`](../web/src/components/plain-text.ts)).
  A turn's number is the read's `seq`; while the answer streams, each main-agent `turn_committed`
  counts one on from the last turn the answer started from. Each turn saves as an analysis
  (`POST /api/contexts/{id}/sessions/{session}/analyses`, `{seq, name}`) under the name given or,
  left blank, the service's default, `answer-<seq>.md`, which the field shows as its placeholder.
  Once saved, the turn links to the analysis's item view under the session's context, where
  `sl-analysis-origin` shows its origin. A refused save shows its problem in the dialog's alert
  and keeps the name given.

Each new element lives in `web/src/components` and fetches nothing; the view does every read and
send.

### Text that is typed and not sent

The page keeps what a person types in a composer and doesn't send, one text for each session and,
for a new chat, one for each context, and shows it when they come back there
([`web/src/page-texts.ts`](../web/src/page-texts.ts), over
[`web/src/sdk/typed-texts.ts`](../web/src/sdk/typed-texts.ts)). The text is dropped once it is sent,
or when its session or context is deleted in this page. It is kept in memory alone, so a reload
loses it.

### Messages that weren't sent

A message a person wrote is kept until the service has it or the person discards it. The page's
unsent messages ([`web/src/unsent.ts`](../web/src/unsent.ts), over
[`web/src/sdk/unsent-messages.ts`](../web/src/sdk/unsent-messages.ts)) write a copy of each message
to `localStorage`, under a key of its own, before it goes: its text, context, session, and
sub-agent, and the session's last activity, last turn, and queued messages as last read. A first
message's copy is written before its session is made, and takes the session's id before the message
is sent.

- **When a copy goes.** On any 2xx, or on a read of the session that shows the text in a queued
  message or a turn that is new since. One such text clears one copy: a message that a 2xx took
  meanwhile, or that was queued already, is counted off first. A copy that a 4xx refused is cleared
  by no read.
- **What became of a message.** A 4xx means that it wasn't sent. After a 5xx, no answer, a stop
  before the answer began, or a page that closed while sending, the page reads the session four
  times over six seconds. If the session's last activity is as it was, or, for a message to the
  main agent, the session still has no name, the message wasn't sent. Otherwise it may have
  arrived.
- **What a person sees.** `sl-unsent-messages`
  ([`web/src/components/unsent-messages.ts`](../web/src/components/unsent-messages.ts)) stands
  directly over the composer ([How a chat view gives way](#how-a-chat-view-gives-way)): each message
  with its reason, Send again, Copy, and Discard, which Put back undoes until the person sends a
  message there or leaves. They come into sight with the chat they stand in. The composer's text is
  never touched. A notice among the page's notices leads to each message, after a reload too. When
  the session is gone, Copy and Discard remain.
- **Send again.** Nothing is sent without a press. The press reads the session first. If the
  message is there, its copy goes and nothing is sent; if the session can't be read, nothing is
  sent; and if it may have arrived and the button didn't say so yet, the button becomes "Send
  again, though it may have arrived" and waits for another press. A message goes again as a plain
  one.
- **Two pages.** A press holds a lock named for the copy (`navigator.locks`) until the outcome is
  known, so a double press, or a press in two tabs, sends once
  ([`web/src/sdk/page-locks.ts`](../web/src/sdk/page-locks.ts)). A browser has no `navigator.locks`
  on a page served over plain HTTP from another host. There a claim in `localStorage` stands in: a
  page writes it, reads it back after 100 ms, and goes on only if the claim is still its own. A
  page that closed leaves a claim that the others wait out, ten seconds at most, so a message that
  was going when the page reloaded shows that much later.
- **A browser that refuses storage.** The page keeps the copy, and says that it lasts only while
  the page is open.

The client sends a message once for each press. A browser may repeat a request by itself, when a
connection it had used before closes with no answer, and the service can't tell the repeat from a
second message.

### The composer's keys

`sl-composer` binds no key, so each chat view binds these to its composer's field:

| Keys | While nothing streams | While the answer streams |
|---|---|---|
| Enter | Sends, through the composer's `send()` | Queues the text as a plain message (202) |
| Ctrl+Enter, ⌘+Enter on macOS | Sends, as Enter does | Sends the text as an interrupting message |
| Shift+Enter | Adds a newline | Adds a newline |
| Escape | Not bound by the view | Cancels the answer |

A key pressed while an input method composes (`isComposing`, or `keyCode` 229) does none of these,
so Enter commits the composition. While the answer streams, the placeholder names the keys:
"Enter queues · Ctrl+Enter interrupts", ⌘+Enter on macOS. The chat sessions view's composer
never streams, so its keys are the first column's.

### Gaps in the chat views

- The session read's `pending` lists the decided calls of sub-agents waiting for a slot, each with
  a `decision` field, which the client filters out before asking
  ([Chat](chat.md#the-stop)).
- `sl-composer` binds no key and sends nothing while busy, so the views bind Enter, Ctrl+Enter, and
  Escape, and queue or interrupt from the composer's text themselves.
- `sl-chat-thread` has no queued state, so the view lists queued messages apart. The 202's body,
  the queued message's id, is lost until web-app-sdk returns a non-stream 2xx body from
  `Client.stream`.
- `sl-chat-thread` holds one thread, so the view swaps its items as the agent shown changes rather
  than the thread showing several agents.
- `sl-chat-thread` labels no message with its addressee, so a message redirected from an ended
  sub-agent shows as the person's without naming the sub-agent it was sent to.
- The session read's `queued` doesn't name a message's sub-agent, so after a reload a queued
  message to a sub-agent no longer says so.
- `sl-chat-thread` has no per-item actions, so the answers to save list apart, in the Answers
  dialog.
- `sl-answer-saves` previews an answer by stripping its Markdown line by line, since the components
  layer can't import web-components' renderer, so an edge of the syntax, such as an escaped
  emphasis mark, may preview otherwise than the thread renders it.
- The session read doesn't name the analyses saved from its turns, so after a reload a saved answer
  no longer links to its analysis and can be saved again, as a new analysis.

## The signal-flow view

`/signals` ([`web/src/views/signals.ts`](../web/src/views/signals.ts)) shows how one ingest job
crossed the architecture, timed layer by layer, as the relay's events arrive. The header's Signals
button, or F, opens it. It spans every context, so it has no context's path or tab row, and it
selects none ([The selection](#the-selection)). While it shows, it holds one read of the relay from
the end, `GET /api/events?start=end` ([Events](events.md#where-a-read-starts)), which resumes from
the last event's cursor when it reconnects, and leaving the view ends the read. It shows only what
it read: a job begun before the view opened shows from its first event read. Its fixed rows are:

- the head: the Signals heading and the Events button;
- the job row: the Job select, 48ch wide whatever its options say, and the read's status line,
  which counts the events read, as "212 events read", or says the read failed with its problem,
  then, on a line of its own, the chosen job's file name, in the strong weight, cut with an ellipsis
  and whole in its `title` beside the job's content and id, so the waterfall below it is plainly
  about one file;
- the pressure row.

Its one region is the chosen job's latency waterfall. As events arrive, the view redraws what it
shows once a frame, in rows that keep their size. It reads the jobs, lanes, and pressure from the
events in pure logic in [`web/src/domains/signals.ts`](../web/src/domains/signals.ts).

- **The jobs.** A job is Bunrei's: its events carry its id as their `correlationid`, and Mikoshi's
  content events name it as their data's `job`. The select lists each job the events hold, the
  latest to start first, each option showing the job's file name and start time. The name is its
  `queued`'s file name, else the name of the item created over its content, else the name the
  items read finds over its content, else the name of this browser's upload of that content, else
  its content's SHA-256's first twelve digits, else its id's first eight. Since the view reads from
  the stream's end, most jobs' `queued` and item creation came before the read; for each content
  no event read names, the view asks once for the first item over it,
  `GET /api/items?sha256=<hex>&size=1` ([Items](items.md#reads-references-and-covered-items)),
  and keeps the name it finds for as long as it shows. Only content no item holds, or a job whose
  events name no content yet, falls to the digits. The select shows the latest job until a person
  chooses one, which it then keeps.
  With no job read, the select is disabled and the waterfall says "No job read yet."
- **The waterfall.** `sl-waterfall`
  ([`web/src/components/waterfall.ts`](../web/src/components/waterfall.ts)), an element that fetches
  nothing, draws the job's lanes on one time axis from the job's earliest time. Each lane is a row
  of its label, its track of bars, and its summary; an open bar grows to the current time each
  second, and a lane with nothing to time shows its label over an empty track. Its seven lanes are:
  - **upload**, from the start of this browser's upload to the item's `mikoshi.item.created`,
    shown only for an upload this browser started;
  - **queue**, from `bunrei.job.queued` to the first `bunrei.job.started`, open while the job waits;
  - **docproc**, the span of the job's events whose `layer` is `docproc`;
  - **docinfer**, the span of the job's events whose `layer` is `docinfer`;
  - **model calls**, go-ai's calls to the model gateway: each `bunrei.job.inference`'s `took_ms` as
    a bar ending at its event, summed up as the calls' count and total;
  - **batch commit**, the commit into pgvector: each Bunrei `bunrei.job.batch` to the
    `mikoshi.content.batch.committed` of its sequence, a tick when its commit wasn't read, summed
    up as the commits' average;
  - **relay to browser**, each of the job's events, and its item's creation, from its time to its
    arrival in the browser, summed up as their p50 and p95, or with no summary for a job with no
    events.
- **What doesn't show.** The view reads the relay's events alone, so three things don't show:
  the gateway's own time, which the model calls lane counts within go-ai's whole call; the depth of
  either work queue, Bunrei's or Mikoshi's follow queue; and the follow queue's redeliveries of
  Mikoshi's follows ([Ingest](ingest.md#following-a-job)).
- **The pressure.** The pressure row shows two lines read from the job events alone, each cut with
  an ellipsis and whole in its `title`. The queue's line counts the jobs queued and neither started
  nor ended, with the oldest one's name and its wait, ticking each second: "Queue: 2 jobs waiting,
  oldest vlf-channel-notes.pdf for 12s", or "Queue: no job waiting". The retries' line counts and
  lists, newest first, each `started` of an attempt above 1 and each `attempt.failed`, each naming
  its job's file as the select does, with the replica that ran the attempt when its `started` was
  read: "Retries: 1: attempt 2 of ghost-tape-3.ogg on bunrei-7f9c4d-b2", or "Retries: none".
- **The Events dialog.** The Events button opens the Events dialog, web-foundation's dialog
  column, with focus on its heading. Its body's one frame holds web-components' `sl-event-log` of
  every event the view read, oldest first, each with its extensions, `layer` and `correlationid`
  among them. The frame holds the log to its own height, so the log's frame scrolls inside it, by
  the wheel and the keyboard, and follows the newest event while the reader is at its end. An event
  whose file is known shows its subject as the file's name and then its id, as
  "ghost-tape-3.ogg · 019adf00-…", cut with an ellipsis and whole in its title: a created item's
  name, the name of the item another event read created for an item's or a reference's event, and
  the job's file, or else its content's, for a job's or a content's event. Its actions row counts
  the events read beside its Close button. While open, the dialog adds events as they arrive.

## The views

Each placeholder ([`web/src/placeholder.ts`](../web/src/placeholder.ts)) names its view, the
client task that fills it, the tasks that add to it, and the elements each uses. The table maps
every view the design page (standards-lab's `docs/data-intelligence.md`, "Data contexts",
"Events", and "The presentation") and the roadmap promise to its task. A new element lives in
`web/src/components`, shaped to graduate into web-components (the backlog goal
`mikoshi-web-graduation`); a stateful client service lives in `web/src/sdk`, shaped to graduate
into web-app-sdk. The client's lint holds the layers' imports to one direction
([README](../web/README.md#how-its-built)).

| View | Task | What the task builds | Elements | Gaps |
|------|------|----------------------|----------|------|
| The context tree, in the side pane | `items-client` | The tree of explicit and query contexts. Its contexts are created, renamed, moved, and deleted from their views, a query context with a filter editor over `route`, `kind`, and `duration` | New: the context-tree browser, `sl-context-tree` | |
| A context's view, `/` and `/contexts/{context}` | `items-client`, then `screens`, then `context-activity` | The items the context covers, its failed uploads, and the actions on it. `context-activity` adds the context's activity | `sl-pagination`, `sl-event-log` | |
| The Upload dialog, opened from the header | `items-client`, then `scroll-regions` | The upload into a target context picked in its tree, through web-app-sdk's `./upload.js`, resumed after a reload ([The Upload dialog](#the-upload-dialog)) | `sl-upload-dropzone`, the context-tree browser | For `mikoshi-web-graduation`: `sl-upload-dropzone`'s `UploadItem` has no waiting state, so an upload waiting for its file shows as failed with a message saying so, and only a failed row shows a message |
| An item's view, `/contexts/{context}/items/{item}` | `items-client` and `signal-flow`, then `standing-analyses`, `lineage` | A file or record through `sl-artifact-viewer`; an analysis with its origin; its details, with the steps of its latest run, an ended ingest's Process again, and the item's Delete, from `signal-flow` ([The item view](#the-item-view)). `standing-analyses` adds an analysis's versions; `lineage` the walk to the source bytes | `sl-artifact-viewer`, `sl-stage-timeline`, the analysis's versions. New: the analysis origin, `sl-analysis-origin`; the lineage walk | |
| Search, `/contexts/{context}/search` | `search-client`, then `lineage` | Hybrid search inside the context from the header's search field, on Enter, each query and each Apply a history entry; one match per hit and item; the filters edited in the Filters dialog ([The search view](#the-search-view)). `lineage` adds a match's walk to the source bytes | `sl-search-results`, `sl-filter-editor`. New: the lineage walk | Three, two for `mikoshi-web-graduation` ([Gaps in the search view](#gaps-in-the-search-view)) |
| All chats, `/chats`, in `places` also in the side pane | `chats`, then `places` | Every context's sessions, the latest active first, found by name, by context, and by what was said ([The list of all chats](#the-list-of-all-chats)) | New: the list of chats, `sl-chat-list` | |
| Chat sessions, `/contexts/{context}/chat` | `chat-client`, then `chats` | The context's own sessions, the latest active first, a page at a time; a composer whose first message creates a session and opens its view ([The chat sessions view](#the-chat-sessions-view)) | `sl-composer`, `sl-chat-list` | No task names which sessions a context's view lists ([Open questions](#open-questions)) |
| A chat session, `/contexts/{context}/chat/{session}` | `chat-client` and `chats`, then `lineage` | The session's turns, its answer streaming after them; citations linked to their items; interrupt, queue, and stop; decisions on the calls an answer waits on; one agent's thread at a time, switched between the main agent and each sub-agent; renaming and deleting the session; the messages that weren't sent ([Messages that weren't sent](#messages-that-werent-sent)); saving its main agent's answers as analyses ([A session's view](#a-sessions-view)). `lineage` adds a citation's walk | `sl-chat-thread`, `sl-composer`. New: the citations, `sl-citations`; the calls that wait, `sl-waiting-calls`; the answer saves, `sl-answer-saves`; the messages that weren't sent, `sl-unsent-messages`; the lineage walk | Nine, for `mikoshi-web-graduation`, web-app-sdk, and the session read ([Gaps in the chat views](#gaps-in-the-chat-views)) |
| The tool-rules dialog, opened from a context's view | `rules-client` | The context's own rules from `/api/contexts/{id}/rules`, each removable; its inherited rules, read-only, nearest first; a new rule by tool and effect, with a keyed tool's one target (`start_subagent`'s) picked in the dialog's own context tree ([The Tool rules dialog](#the-tool-rules-dialog)). An "always allow" decided in `chat-client` shows as a rule | The context-tree browser. New: the tool rules, `sl-tool-rules` | |
| The signal-flow view, `/signals` | `signal-flow`, over `event-relay`'s stream | One job's latency waterfall across seven lanes, chosen in the Job select; the queue's and the retries' pressure; every event read, in the Events dialog ([The signal-flow view](#the-signal-flow-view)) | `sl-event-log`. New: the latency waterfall, `sl-waterfall` | |
| The admin overlay, opened from the header | `admin-overlay` | Bunrei's prompt overrides per profile and stage; Mikoshi's agent prompt override (`agent-prompt`), each with its default and active override; the embedding spaces' status, activation, and rollback (`space-switch`) | Opened as `sl-settings` is, in the Settings and Help pattern | |
| Not found | `client-design` | Says that nothing is at the path, or under a context that isn't there, and links the root context | | |

`event-relay`, `agent-prompt`, and `space-switch` have no view of their own: `event-relay` is the
stream the live views read ([Events](events.md)), and the other two are edited in the admin
overlay.

### Open questions

One home is open, and this page doesn't decide it:

- **A context's sessions activity.** The chat sessions view lists a context's own sessions and a
  session's view renames and deletes it ([The chat views](#the-chat-views)), but no task names which
  sessions, if any, a context's own view lists beside its items.

## The demo walk

The presentation runs through the client over the demo dataset
([dataset](https://github.com/JaimeStill/capstone-data-intelligence/blob/main/context/dataset.md)):
three top-level explicit contexts, `tour`, `share` with its five branches, and `views`, whose
query contexts filter on `route` and `duration`. The presenter performs its live steps and uploads
its live files in the client, so each step lands on a view above:

1. **The tree.** At `/`, the side pane shows `tour`, `share`, and `views`. Choosing a context
   navigates to its view, which selects it.
2. **The create.** In `share/intelligence`'s view, the presenter creates `vlf-channel-shift` under
   it (`items-client`).
3. **The rename.** `share/information-operations` is renamed `information-advantage`.
4. **The move.** `share/operations-planning/exercise-quiet-harbor` moves under `share`.
5. **The first upload.** Ghost Tape No. 10, `ghost-tape-no-10.ogg`, is dropped into
   `share/psyops` in the Upload dialog, opened on that context's view. Its item view shows its
   stages advancing live (`signal-flow`), and `/signals` shows each layer it crosses. The `audio`
   query context under `views`, whose filter is `route` `eq` `audio`, selects it when its route is
   `audio`.
6. **The second upload.** OPORD v2, `opord-26-03-v2.docx`, which supersedes OPORD v1, is dropped
   into `exercise-quiet-harbor`, the context the dataset places it in, which the move has made
   `share/exercise-quiet-harbor`.
7. **Search and chat.** The header's search field and the context's chat tab find and cite what the
   uploads added, inside the selected context alone (`search-client`, `chat-client`), and a citation
   walks back to the source bytes (`lineage`). In `share`'s chat tab, the presenter's first message,
   sent with Enter, starts a session and opens its view. There the presenter asks about the uploads,
   again with Enter in the composer; the answer streams with its citations linked to their items,
   and the presenter saves it from the Answers dialog as an analysis, whose item view shows its
   origin.

The client's live tier, `mise -C web run live`, walks the same kinds of step through the client
against a running Mikoshi: a create, a rename, and a move, uploads, one of them interrupted by a
reload and resumed, and a chat whose answer is saved. It walks a small dataset of its own, not the
demo's, and then deletes an item, kills Bunrei mid-job, and retries a cancelled ingest. The
[README](../web/README.md#the-live-tier) gives its steps and how to run it.

## The screenshot review

`mise -C web run screenshots` builds the client and captures every route's page, and the dialogs and
long content that a full page doesn't show, at 390px and at 1280px, text at 100%, light and dark, in
web-foundation's six profiles. The `layouts-*` pages show both layouts, at 768px too. The pages come
from the fixture API, so a run needs no service or stack. The [README](../web/README.md#screenshots)
lists the pages and the profiles, and
[`web/scripts/screenshots.config.ts`](../web/scripts/screenshots.config.ts) describes each.

A review runs one profile, scheme, or page at a time through the flags after `--`, which the
client's README lists ([Screenshots](../web/README.md#screenshots)). The captures go to
`web/screenshots/`, which git ignores, so they are never committed. The check never runs the
review.

Each later client task adds its pages to the description.

## Rejected alternatives

- A third pane docking the chat beside the view.
- View links in the side pane instead of a tab row.
- `?context=` on flat routes instead of the context in the path.
- Reading the live API in the skeleton. Each later task reads what its view needs.
- Every palette × space × type combination, 16, for the review, instead of web-foundation's six
  profiles.
- Shoelace's `sl-tree` for the tree browser: its own styling works against the foundation's
  sheets, and its `sl-` tags collide with web-components'.
- A page per view instead of one reference page.
- Folding the rules dialog into `chat-client`: it is its own task, `rules-client`.
- A Search tab in a context's tab row, instead of the header's search field.
- A flat `/search?context=` route for the results, instead of `/contexts/{context}/search`.
- Searching the items as the person types: each search embeds the query, so the view searches on Enter.
  The search of the chats asks no model, so it follows the typing.
- A More control or always the maximum size: the view reads the default size.
- Filters edited inline or in a second region, instead of the Filters dialog.
- A local element for the hits, or a new filter element, instead of `sl-search-results` and
  `sl-filter-editor`.
- An item name on the search API's occurrence, instead of reading each item's name.
