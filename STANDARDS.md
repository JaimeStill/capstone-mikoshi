# capstone-mikoshi standards

The judgement calls the standards-reviewer applies to capstone-mikoshi, beyond what `mise run check`
enforces. Each is one line; the architecture pages hold the reasoning.

- The `web/` boundary mirrors the web stack: elements in its components layer, stateful client services in its app-SDK layer, each shaped to graduate (`mikoshi-web-graduation`); nothing outside `web/` imports from it but the composition root.
- The `sdk/` boundary holds the agent loop, its tool contract, and its session store interface, shaped to graduate into go-ai as its agent loop (the harness goal); it imports go-ai and the standard library alone, which the check's depguard rule enforces, and nothing outside `sdk/` imports from it but the domain packages that use it and the integration tier.
- `architecture/standards/go-elemental/principles/topology-and-naming.md`: `cmd/server`, `internal/app`'s layer files, and the domain packages.
- `architecture/principles/composition-root.md`: `internal/app` builds each domain service from the infrastructure nodes it uses.
- `architecture/principles/agent-separation.md`: the agent area in `.agent/`, the agent profile in `mise.agent.toml`, and `MISE_ENV=agent` in the Claude settings' `env`.
- `architecture/principles/comments.md`: every comment.
- `architecture/standards/web-elemental/principles/stable-layout.md`: nothing in the client shifts
  layout as data arrives, and a value breaks only between its segments.
- `architecture/standards/web-elemental/principles/app-keys.md`: the client binds its keys, one
  key per header action, and no `web/src/components` element binds one.
- `architecture/standards/web-elemental/principles/dialog-focus.md`: each dialog opens on its
  first editing or choosing control, else its heading, never on Close.
- `architecture/standards/web-elemental/principles/scroll-regions.md`: the page never scrolls; each
  view's fixed rows sit around its regions, and each dialog is a header, a scrolling body, and an
  action row.
- `architecture/principles/interfaces.md`: the client's screens.
- `architecture/standards/web-elemental/principles/focused-workspaces.md`: a view focuses one
  feature, and its other tools open on demand.

## Design

- Each view is a `.fixed-rows` column around its `.scroll-frame` regions, which share its height
  equally, with two exceptions: the chat view's queued strip, capped at a quarter of the view, and
  its strip of unsent messages, capped at half.
- A view or dialog is finished at 390px, 768px, and 1280px, in both layouts, text at 100%, in every
  profile, light and dark, with nothing scrolling sideways.
- Layout comes from web-foundation's classes and tokens; the client adds no viewport or scroll
  rule of its own, only the flex share that holds a component's height where the component
  scrolls inside it.
- A visual change's session brief carries its screenshots at those widths; the architect's
  acceptance is the design review.
