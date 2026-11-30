# mikoshi

A web client on the standards-lab stack, written by webappgen into a Go web service, which embeds
its build and serves it with go-web-sdk's `NewClient`. It takes each of the stack's layers,
web-foundation, web-icons, web-components, and web-app-sdk, by its exact release tag, and `lit` at
the release web-components pins, and pins its toolchain with [mise](https://mise.jdx.dev).

## Tasks

```sh
mise install       # the pinned tools; reads the network
mise run install   # the pins and node_modules, from pnpm-lock.yaml; reads the network
mise run check     # lint, types, the unit tier, the build, its size, and the browser tier
mise run build     # build the app into dist/, which the service embeds
mise run screenshots  # capture each route's page into screenshots/, after the build
mise run live      # the demo walk against a running Mikoshi at MIKOSHI_URL; skips when it is unset
mise run currency  # report every tool, package, and layer pin behind its latest; reads the network
```

Only `install` and `currency` read the network. No other task installs a missing tool; each names
`mise run install` when one is missing. The check, a file task in [`mise-tasks/`](mise-tasks/), runs
the step scripts in `scripts/check/` in turn and stops at the first that fails. Its size step is a
report, with no budget. The check needs no Go: its browser tier serves the build behind the shell
`NewClient` renders, and answers `/api/` from fixtures (`test/browser/support/api.ts`), a fake of
the routes the views read and the side pane's actions write over a small context tree in the
dataset's names, each answer in the service's JSON shape and each refusal the service's problem
document. Its covered-items read pages a handful of items, files of a few media types, a record,
and analyses, in every ingest state, three a page by default. Each item has small content of its
own, which sets its size and SHA-256: a short Opus recording for the audio
(`test/browser/support/ghost-tape.ogg`), an empty zip for the Word document, a one-page PDF, and
text for the Markdown and JSON. Its item read adds an analysis's origin, and its content read
answers the bytes under the headers the service's content route writes. The analyses cover the
origin's kinds: a saved answer, an extraction, and two bound analyses of one sub-agent, the second
continuing the first, one approved by a person and one allowed by a rule. Its uploads are enough of
go-web-sdk's draft-16 resumable upload handler for web-app-sdk's uploader: a creation, a HEAD of
the offset, appends at it, a cancel, and a completion that checks the whole file against the
creation's Repr-Digest, failing a different file with the handler's 400, and otherwise creates a
file item in no context; a reference places an item in an explicit context and answers a query
context's 409. Each server holds its own copy of the tree, the items, and the uploads, so one
test's changes never reach another's, and may delay each append so a case can reload mid-upload. Each later client task adds the routes and fixtures its views read. An agent (`MISE_ENV=agent`) also has a `check:<step>` task for each step script
in `scripts/check/`.

The client has no dev server or preview of its own: the service serves it. In the service's root,
`mise run serve` builds the client, then runs the service, and `mise run dev` builds the client,
then rebuilds it on each change with `vite build --watch` while air rebuilds and restarts the
service.

## Screenshots

`mise run screenshots` builds the client, then runs web-tooling's `web-screenshots` bin over the
capture description, [`scripts/screenshots.config.ts`](scripts/screenshots.config.ts). The bin
captures each route's page at 390px with text at 200% and at 1280px, light and dark, at the six
profiles of web-foundation's `--all`: zen with regular space and mono type (the default), github,
catppuccin, everforest, compact, and sans. The browser tier's shell server,
`test/browser/support/build.ts`, serves the pages and the fixture API, so a run needs no Go,
service, or stack, and each capture waits for the page's context paths to show, the side
pane's context tree to finish reading, expanded down to the selected context, a context
view's list of items to finish reading its first page, and an item view's content to finish
reading and its origin's links to show their labels. The `item` page is a file's item view, an
audio file in share/psyops, and the `analysis` page an analysis's, a bound analysis there. The
captures go to `screenshots/`, which git ignores. The check never runs the screenshots.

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
reaches only the loopback, so the Mikoshi runs on this host.

It reads capstone-data-intelligence's definition, `dataset/dataset.json` in that repository's
checkout beside this one unless `DATASET_DEFINITION` names another, and the live files from its
cache, `.cache` beside the definition unless `DATASET_CACHE` names another, as `dataset source
fetch` fills it. Over the tree `dataset tree load` leaves, it:

1. Performs the definition's live steps in the side pane's dialogs: creates
   `share/intelligence/vlf-channel-shift`, renames `share/information-operations` to
   `information-advantage`, and moves `share/operations-planning/exercise-quiet-harbor` under
   `share`.
2. Uploads each live file on the view of its context, at the path the context has after the
   steps, so OPORD v2 goes to `share/exercise-quiet-harbor`, and checks the context covers a new
   item with the file's SHA-256. A script the DevTools Protocol adds to each new document rewrites
   `#app-config` once the document is parsed, before the app's modules run, giving it an
   `uploadChunkSize` of 1 MiB, below the Ghost Tape's 3,228,201 bytes; the service is unchanged.
   The Ghost Tape's third append is held by the protocol's request interception while the page
   reloads, so the server holds its first two; the view lists it as waiting for its file, and the
   same file picked again finishes it.
3. Creates a session in `share`, the context covering both uploads, sends a message, reads the
   answer's stream to its `done`, saves the session's last turn as the analysis `live-answer.md`,
   and opens its item view, which shows its origin: a saved answer, its context, session, and turn.

A run needs a freshly loaded tree, and refuses to start, naming what is already there, when a
step has run. To run it:

```sh
mise run db:up                       # in the service's root: PostgreSQL, SeaweedFS, and NATS
mise run serve                       # in the service's root, with AI_GATEWAY_TOKEN from fnox
mise run dataset -- tree load        # in capstone-data-intelligence, MIKOSHI_URL as below
MIKOSHI_URL=http://localhost:8080 mise -C web run live
```

Before a second run, `mise run dataset -- tree reset`, then `tree load`, in
capstone-data-intelligence. The uploaded items and the saved analysis stay in the service.

## Config

The service writes the app's config, `{"apiBase": "<URL>"}`, into the shell as its `#app-config`
element, a `<script type="application/json">`: the API the app calls, a URL or a path resolved
against the page's base. The app reads it once, at start. The service takes it from the
`clientAPIBase` constant in its `internal/app/client.go`, which webappgen wrote from `--api-base`
as `/api/`. The config may also give `uploadChunkSize`, a positive integer, the most bytes one
append of an upload carries; without it an append carries as much as the server's
`max_append_size` allows.

## Deploy

Build the client, then the service: `mise run build` writes the app to `dist/`, and the service's
build embeds it through the Go package beside this README, which exports `Dist`, `Entry`, and
`RenderBlocking` for `NewClient`. The binary carries the client, so a deployment ships it alone.
The Go package compiles only once `dist/` is built; `dist/` is never committed.

## How it's built

- `NewClient` renders the shell from the build's manifest, `dist/.vite/manifest.json`, with an
  empty `<body>`. `src/page.ts` draws the foundation's application page into it before the browser
  first paints: its header's buttons open the Help and Settings dialogs through invoker commands
  (`commandfor` and `command`), their `data-keys` bind ? and S through the foundation's `keys.js`,
  and each glyph is the markup of web-icons' module for its icon, as no build fills a page the
  service renders.
- The page is two panes under the header ([Client](../docs/client.md#the-layout)). The side pane
  is web-components' `sl-drawer`, labelled Contexts. It is docked at 48rem and wider; below that
  it is a modal drawer, which the header's side pane button opens by the custom invoker command
  `--show`, answered in `src/main.ts`, and Escape closes. The drawer's module loads with the
  entry, so `src/app.css` hides the drawer until it is defined. The main pane is `<main>`, where
  the router mounts each view. It spans the whole width between the gutters, not the 80ch
  reading column.
- A context's views open with its path of names, such as `share/psyops`, and a tab row linking its
  context, search, and chat views (`src/views/context-tabs.ts`); the side pane shows the selected
  context's path too.
- A context's view lists the items the context covers in web-components' `sl-document-list`, a
  page at a time, through the items service, `src/domains/items.ts`, which reads
  `GET /api/contexts/{id}/items`, the first page at the service's default size and each page or
  page size the list asks for in its place. The service's `documentItem` maps each item to the
  list's `DocumentItem`, a pure function the unit tier tests: its `media_type` is the content type
  and its `ingest` the status, toned `active` while running, `complete` once completed,
  `incomplete`, and `failed`, and muted while pending or once cancelled. Opening an item navigates
  to its item view under the context. A context that covers none shows the list's empty state.
  Below the list, web-components' `sl-upload-dropzone` uploads the files dropped or picked on it
  through the page's uploads, `src/uploads.ts`: each file is created and sent with web-app-sdk's
  `./upload.js` uploader under `/api/uploads`, its progress and a cancel in the dropzone's row,
  and once the completing response names the file item it created, placed in the context through
  the items service's `place`, `PUT /api/contexts/{id}/items/{item}`, and the list reads its page
  again. The uploads live as long as the page, so one goes on while another view shows. Each
  unfinished upload is kept in `sessionStorage` by `UploadQueue` (`src/sdk/upload-queue.ts`): its
  location, its file's name and size, its context, and, once completed, its item, never its
  bytes, and every read and write is guarded, so a storage that throws leaves uploads working,
  unresumable. On mounting, the view lists each of its context's stored uploads as waiting for its
  file, the dropzone's failed state with a message, as it has no waiting state, and places each
  completed one. A file picked again with a waiting upload's name and size resumes it with the
  uploader's `open`, from the server's offset; a different file fails with the server's problem.
  The dropzone is disabled until the context's path is read, and a query context's stays disabled,
  saying why. Below it, a placeholder stands for the context's activity.
- An item's view (`src/views/item.ts`) reads the item through the items service's `find`,
  `GET /api/items/{id}`, and shows its name and its type, media type, size, creation, and ingest
  state over its content in web-components' `sl-artifact-viewer`. The content is read through the
  service's `content`, `GET /api/items/{id}/content`, as text or as a Blob, whichever the viewer's
  `viewOf` asks for the media type: Markdown, JSON, and other text as text, and audio, a PDF, or a
  type the viewer doesn't know, a Word document's among them, as a Blob. A failed read of the item
  or of its content shows the viewer's error state with the problem. An analysis's view also shows
  its origin in `sl-analysis-origin` (`src/components/analysis-origin.ts`), a lit element that
  fetches nothing: it takes the origin, the labels for its ids, and how to link them, and lists
  each field its kind keeps. Its kind, by the fields only that kind keeps, and the words a chunk
  key and a span show as are pure logic in `src/components/origin-fields.ts`, which the unit tier
  tests. The view labels the origin's contexts by their paths and its cited and continued items by
  their names as their reads arrive, and links a context to its view and an item to its view under
  the context the citations were resolved in, a bound analysis's target and any other's context.
  Below them, a placeholder stands for the analysis's versions, the item's stages, and the lineage
  walk.
- The side pane's context tree is `sl-context-tree` (`src/components/context-tree.ts`), a lit
  element that follows the WAI-ARIA tree pattern and fetches nothing: it takes nodes and the
  selected id, and sends `expand`, `collapse`, `select`, and `more` events carrying a node's id. Its
  rows and keys are pure logic in `src/components/tree-rows.ts`, which the unit tier tests. The
  app's `ContextTreeModel` (`src/context-tree.ts`) holds the contexts read so far and reads a
  context's children a page at a time through the contexts service's `children`, from the last
  page's cursor, when it is expanded or its "more" row is chosen. The entry starts the tree with
  the root expanded, navigates to a context's view on `select`, and, on each selection, expands the
  tree down to the selected context along the path the side pane read, reading further pages to
  reach it, and marks it. The fixture API's children read pages two contexts at a time, so the
  root's three children take two pages. Each reads `GET /api/contexts/{id}/path` through the contexts service,
  `src/domains/contexts.ts`, over web-app-sdk's client, which `src/api.ts` makes from the config's
  `apiBase`. The path shows in `sl-context-path`, a lit element in `src/components`, "root" for
  the root context and the id for a context whose path can't be read. Under the selection, the side
  pane's actions, `src/context-actions.ts`, act on the selected context through the contexts
  service's create, rename, move, and delete, each in a native dialog the page draws
  (`src/page.ts`), in the Help and Settings pattern: New context creates an explicit or a query
  context under an explicit one, a query context's filter written in `sl-filter-editor`
  (`src/components/filter-editor.ts`), whose fields and operators per field type are pure logic in
  `src/components/filter-conditions.ts`; Rename; Move, its new parent picked in a second
  `sl-context-tree` over a `ContextTreeModel` of its own; and Delete, which asks again with the count
  of descendants a 409 names. Each dialog shows a refusal's problem, and a refused filter's
  conditions by their index. The model places a context created, renamed, or moved among its
  parent's children read so far, and drops a deleted one with its subtree. Each placeholder, `src/placeholder.ts`, names
  its view or pane, the later client task that fills it, and the elements that task uses.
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
  constructed `CSSStyleSheet`, and a plain `import "./x.css"` stays CSS Vite bundles. It rewrites
  the app's own `src/components/` too, whose `sl-filter-editor` and `sl-analysis-origin` adopt the
  foundation's sheets. The plugin
  parses with `rolldown/utils`, which it doesn't declare, so `package.json` declares rolldown at
  the version Vite resolves.
- The build targets es2024 for `src/main.ts`'s top-level await, which every browser the router
  needs supports.
- `mise run currency` holds typescript to typescript-eslint's peer range and rolldown to vite's
  dependency range, so the build runs on the rolldown that vite is tested with, and lit to the
  release the installed web-components depends on, so the app's elements run the lit its do.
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
- `src/` has three source layers, and eslint-plugin-boundaries holds their imports to one
  direction. `src/components/` holds elements bound for web-components and imports only itself,
  lit, marked, web-foundation, and web-icons. `src/sdk/` holds stateful client services bound for
  web-app-sdk, the stored queue of unfinished uploads among them, and imports only itself. The app, the rest of `src/`, imports itself, both layers,
  and the dependencies `package.json` declares. The `layers` table in `eslint.config.js` defines
  the rule, and `test/unit/layers.test.ts` proves it by linting a tree of allowed and forbidden
  imports.
- Chrome for Testing publishes no checksums: a chrome-headless-shell bump takes each platform's
  sha256 and size from its download by hand. mise caches downloads by checksum, so a bump that
  keeps the old sha256 installs the old build; the browser tier refuses a binary whose version
  isn't the pin.
