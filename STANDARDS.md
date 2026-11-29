# capstone-mikoshi standards

The judgement calls the standards-reviewer applies to capstone-mikoshi, beyond what `mise run check`
enforces. Each is one line; the architecture pages hold the reasoning.

- The `web/` boundary mirrors the web stack: elements in its components layer, stateful client services in its app-SDK layer, each shaped to graduate (`mikoshi-web-graduation`); nothing outside `web/` imports from it but the composition root.
- The `sdk/` boundary holds the agent loop, its tool contract, and its session store interface, shaped to graduate into go-ai as its agent loop (the harness goal); it imports go-ai and the standard library alone, which the check's depguard rule enforces, and nothing outside `sdk/` imports from it but the domain packages that use it and the integration tier.
- `architecture/standards/go-elemental/principles/topology-and-naming.md`: `cmd/server`, `internal/app`'s layer files, and the domain packages.
- `architecture/principles/composition-root.md`: `internal/app` builds each domain service from the infrastructure nodes it uses.
- `architecture/principles/agent-separation.md`: the agent area, `.agent/`; the agent profile, `mise.agent.toml`; and the settings `env`, `MISE_ENV=agent`.
- `architecture/principles/comments.md`: every comment.
