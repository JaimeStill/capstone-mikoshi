# Testing

Tests run in two tiers. The unit tier, `go test -race ./...`, is hermetic, touching no service,
network, or disk, and runs on every pull request. The integration tier is the `integration` package:
an untagged harness that builds `cmd/server` once, runs it as a subprocess configured by `MIKOSHI_*`
variables on a port it reserved, and drives it through its HTTP surface with go-core's
`process/processtest` and go-web-sdk's `webtest`. Under the `integration` build tag, its suite
asserts the service's behavior through its API. The tier runs below the per-PR rate by design
([Running the integration tier](#running-the-integration-tier)), and a release is cut only from a
main whose run has passed.

Tests are black-box, driving the exported API. Each package's unit tests live in `<pkg>/test/`, in
the `_test` package golangci-lint's `testpackage` requires, and `internal/app`'s fixtures are in the
internal [`apptest`](../internal/app/apptest/doc.go) package. No package has a white-box
`export_test.go`, and `cmd/server` has no unit tests; the integration tier runs it
(`architecture/standards/go-elemental/principles/tests-and-docs.md`).

`internal/app`'s graph tests check the composition itself. Each `Nodes` field names its node
(go-core's `graphtest.CheckNames`). A Build of the root set, `App.Roots` plus the lifecycle
configuration node, builds exactly what `Run` builds; in it the server is alone in the top layer,
a reactor sits below the server by its membership of the reactors group alone, and no order
between nodes is dropped but one: the server's order after the reactors group, while the group
is empty. Each check is shown failing on a fixture that breaks it, with the layer table.

The suite asserts the baseline: boot, both probes, the drain, startup failing when the database
can't be reached, and, through `integration.Run`, a bad `MIKOSHI_*` value failing the configuration
load. The client's cases assert the shell at `/` and at a deep link, a built asset's caching, a
missing asset's 404 problem, and that the probes and `/api/` are not answered by the shell. The
admin and schema cases assert the migrated schema, pgvector's status, the reset to `empty`, space
1's index serving a nearest-neighbour query, and a wrong-dimension vector refused in space 1.

## Running the integration tier

`mise run integration` runs the integration tier on a developer's machine, and CI's integration
job runs the same task on push to main and on demand. The task:

1. starts PostgreSQL on `127.0.0.1:5441`, SeaweedFS on `8337`, and NATS on `4229`, under the
   `integration` compose profile, as the isolated compose project `mikoshi-integration`, with
   their data on tmpfs;
2. runs the suite, where each test makes its own empty throwaway database on the server
   `MIKOSHI_INTEGRATION_DSN` names, and points the service at it, the gateway
   `MIKOSHI_INTEGRATION_STORAGE` names, and the NATS server `MIKOSHI_INTEGRATION_NATS` names;
3. runs the live tests that `MIKOSHI_INTEGRATION_EMBEDDING`, `MIKOSHI_INTEGRATION_AGENT`
   ([Secrets](secrets.md)), and `MIKOSHI_INTEGRATION_BUNREI` ([Ingest](ingest.md#testing))
   enable;
4. prints the stack's logs if the run fails, and tears the stack down.

`POSTGRES_PORT` moves the integration port too, and `MIKOSHI_INTEGRATION_DSN` follows it. The
integration stack never touches the development stack or its volume.
