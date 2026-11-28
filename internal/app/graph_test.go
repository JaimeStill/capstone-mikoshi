package app_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-core/graph"
	"github.com/standards-lab/go-core/graph/graphtest"
	"github.com/standards-lab/go-core/lifecycle"
	"github.com/standards-lab/go-core/reactor"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-storage/storagetest"
	"github.com/standards-lab/go-web-sdk"

	"github.com/JaimeStill/capstone-mikoshi/internal/app"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestGraph_NodesNamedByTheirFields(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	graphtest.CheckNames(t, a.Nodes())
}

func TestGraph_ReadinessChecks(t *testing.T) {
	cfg := configtest.Config(t)
	a := app.New(cfg, io.Discard)
	sys := buildAsRun(t, a)

	var got []string
	for _, c := range lifecycle.New(sys, cfg.Config).Checks() {
		got = append(got, c.Name)
	}
	if want := []string{"database", "storage", "broker", "schema", "sweeper", "relay"}; !slices.Equal(got, want) {
		t.Errorf("checks = %v, want %v\nlayers:\n%s", got, want, sys)
	}
}

func fakeStorage(t *testing.T, a *app.App) *storagetest.Fake {
	t.Helper()
	fake := storagetest.NewFake(storagetest.Options{NoContainer: true})
	a.Graph().Replace(a.Nodes().Storage, func(s *graph.Scope) (*storage.Store, error) {
		return storage.New(fake, s.Use(a.Nodes().Config).Storage), nil
	})
	return fake
}

func TestGraph_StorageReadinessFollowsTheStore(t *testing.T) {
	cfg := configtest.Config(t)
	a := app.New(cfg, io.Discard)
	fake := fakeStorage(t, a)
	sys := buildAsRun(t, a)

	var check lifecycle.ReadinessChecker
	for _, c := range lifecycle.New(sys, cfg.Config).Checks() {
		if c.Name == a.Nodes().Storage.Name() {
			check = c.Checker
		}
	}
	if check == nil {
		t.Fatalf("no %s readiness check\nlayers:\n%s", a.Nodes().Storage.Name(), sys)
	}
	if check.Ready() {
		t.Error("storage ready before Start, want not ready")
	}

	store := sys.Get(a.Nodes().Storage)
	if err := store.Start(t.Context()); err != nil {
		t.Fatalf("Start: %v", err)
	}
	t.Cleanup(func() { _ = store.Shutdown(context.Background()) })
	if !fake.HasContainer() {
		t.Error("Start did not ensure the container")
	}
	if !check.Ready() {
		t.Error("storage not ready after Start")
	}

	fake.SetDown(true)
	if check.Ready() {
		t.Error("storage ready during an outage, want not ready")
	}
	fake.SetDown(false)
	if !check.Ready() {
		t.Error("storage not ready after the outage ended")
	}
}

func TestGraph_SchemaBetweenDatabaseAndServer(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	sys := buildAsRun(t, a)
	n := a.Nodes()

	for _, r := range []graph.Ref{n.Database, n.Schema} {
		if !sys.Has(r) {
			t.Fatalf("%s is not in the System\nlayers:\n%s", r.Name(), sys)
		}
	}
	d, sc, sv := sys.LayerOf(n.Database), sys.LayerOf(n.Schema), sys.LayerOf(n.Server)
	if d >= sc || sc >= sv {
		t.Errorf("%s in layer %d, %s in layer %d, %s in layer %d; want the schema above the database and below the server\nlayers:\n%s",
			n.Database.Name(), d, n.Schema.Name(), sc, n.Server.Name(), sv, sys)
	}
}

func TestGraph_ServerReachesTheAdminMount(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	n := a.Nodes()
	sys, err := a.Graph().Build(n.Server)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	for _, r := range []graph.Ref{n.Schema, n.Gate, n.Database} {
		if !sys.Has(r) {
			t.Errorf("the server's Build does not reach %s\nlayers:\n%s", r.Name(), sys)
		}
	}
	if slices.Contains(a.Roots(), graph.Ref(n.Schema)) {
		t.Errorf("roots = %v, want the schema reached through the server, not listed", a.Roots())
	}
}

func TestGraph_ServerReachesTheStorageThroughItems(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	n := a.Nodes()
	sys, err := a.Graph().Build(n.Server)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	for _, r := range []graph.Ref{n.Items, n.Uploads, n.Storage} {
		if !sys.Has(r) {
			t.Errorf("the server's Build does not reach %s\nlayers:\n%s", r.Name(), sys)
		}
	}
	if sys.LayerOf(n.Storage) >= sys.LayerOf(n.Items) {
		t.Errorf("%s in layer %d, %s in layer %d; want the storage below the items\nlayers:\n%s",
			n.Storage.Name(), sys.LayerOf(n.Storage), n.Items.Name(), sys.LayerOf(n.Items), sys)
	}
	if slices.Contains(a.Roots(), graph.Ref(n.Storage)) {
		t.Errorf("roots = %v, want the storage reached through the items, not listed", a.Roots())
	}
}

func TestGraph_SweeperIsAReactorAboveTheSchema(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	n := a.Nodes()
	members, err := a.Graph().Build(n.Reactors)
	if err != nil {
		t.Fatalf("Build of %s: %v", n.Reactors.Name(), err)
	}
	if !members.Has(n.Sweeper) {
		t.Fatalf("%s is not a member of %s\nlayers:\n%s", n.Sweeper.Name(), n.Reactors.Name(), members)
	}

	sys := buildAsRun(t, a)
	if sys.LayerOf(n.Schema) >= sys.LayerOf(n.Sweeper) {
		t.Errorf("%s in layer %d, %s in layer %d; want the sweeper above the schema\nlayers:\n%s",
			n.Schema.Name(), sys.LayerOf(n.Schema), n.Sweeper.Name(), sys.LayerOf(n.Sweeper), sys)
	}
	if err := serverAlone(sys, n.Server); err != nil {
		t.Error(err)
	}
}

func TestGraph_RelayIsAReactorAboveTheSchemaAndTheBroker(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	n := a.Nodes()
	members, err := a.Graph().Build(n.Reactors)
	if err != nil {
		t.Fatalf("Build of %s: %v", n.Reactors.Name(), err)
	}
	if !members.Has(n.Relay) {
		t.Fatalf("%s is not a member of %s\nlayers:\n%s", n.Relay.Name(), n.Reactors.Name(), members)
	}

	sys := buildAsRun(t, a)
	for _, below := range []graph.Ref{n.Schema, n.Broker, n.Gate} {
		if sys.LayerOf(below) >= sys.LayerOf(n.Relay) {
			t.Errorf("%s in layer %d, %s in layer %d; want the relay above it\nlayers:\n%s",
				below.Name(), sys.LayerOf(below), n.Relay.Name(), sys.LayerOf(n.Relay), sys)
		}
	}
}

func TestGraph_SweeperRegistersEachReclaimer(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	sweeper := buildAsRun(t, a).Get(a.Nodes().Sweeper)
	for _, name := range []string{"expired_uploads", "pending_blobs", "orphan_blobs", "outbox_messages", "inbox_messages", "sessions"} {
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Errorf("Nudge(%q) panicked: %v; want the reclaimer registered", name, r)
				}
			}()
			sweeper.Nudge(name)
		}()
	}
	defer func() {
		if recover() == nil {
			t.Error("Nudge of an unregistered name did not panic; want only the domains' reclaimers and the messaging retentions registered")
		}
	}()
	sweeper.Nudge("unregistered")
}

func runSet(a *app.App, extra ...graph.Ref) []graph.Ref {
	return append(append(a.Roots(), a.Nodes().LifecycleConfig), extra...)
}

func buildAsRun(t *testing.T, a *app.App, extra ...graph.Ref) *graph.System {
	t.Helper()
	sys, err := a.Graph().Build(runSet(a, extra...)...)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	return sys
}

func observeRun(t *testing.T, a *app.App) []graph.Ref {
	t.Helper()
	var ran []graph.Ref
	a.Graph().Observe(func(r graph.Ref) { ran = append(ran, r) })
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if code := a.Run(ctx, io.Discard); code != 0 {
		t.Fatalf("Run = %d, want 0", code)
	}
	return ran
}

func layerError(sys *graph.System, format string, args ...any) error {
	return fmt.Errorf(format+"\nlayers:\n%s", append(args, sys)...)
}

func wantGuardFails(t *testing.T, err error, sys *graph.System, mention string) {
	t.Helper()
	switch {
	case err == nil:
		t.Fatalf("the guard passed a fixture that breaks it\nlayers:\n%s", sys)
	case !strings.Contains(err.Error(), mention):
		t.Errorf("guard error = %q, want it to name %s", err, mention)
	case !strings.Contains(err.Error(), "\nlayers:\n"+sys.String()):
		t.Errorf("guard error = %q, want it to carry the layer table:\n%s", err, sys)
	}
}

func TestGraph_RootsBuildAsRun(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	ran := observeRun(t, a)

	sys := buildAsRun(t, a)
	for _, r := range ran {
		if !sys.Has(r) {
			t.Errorf("Run built %s, the root set's Build did not", r.Name())
		}
	}
	for _, d := range sys.Dependencies() {
		if !slices.Contains(ran, d.Ref) {
			t.Errorf("the root set's Build built %s, Run did not", d.Name)
		}
	}
	if t.Failed() {
		t.Logf("layers:\n%s", sys)
	}
}

func serverAlone(sys *graph.System, server graph.Ref) error {
	if !sys.Has(server) {
		return layerError(sys, "%s is not in the System", server.Name())
	}
	top := sys.LayerOf(server)
	var beside []string
	for _, d := range sys.Dependencies() {
		if d.Ref != server && sys.LayerOf(d.Ref) >= top {
			beside = append(beside, d.Name)
		}
	}
	if len(beside) > 0 {
		return layerError(sys, "%v at or above %s's layer %d; want %s alone in the top layer",
			beside, server.Name(), top, server.Name())
	}
	return nil
}

func TestGraph_ServerAloneInTopLayer(t *testing.T) {
	t.Run("as defined", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		if err := serverAlone(buildAsRun(t, a), a.Nodes().Server); err != nil {
			t.Error(err)
		}
	})

	t.Run("a node above the server", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		n := a.Nodes()
		above := a.Graph().Define("above", func(s *graph.Scope) (*web.Server, error) {
			return s.Use(n.Server), nil
		})
		sys := buildAsRun(t, a, above)
		wantGuardFails(t, serverAlone(sys, n.Server), sys, "above")
	})
}

func fixtureReactor(a *app.App, name string, opts ...graph.Option) *graph.Node[*reactor.Reactor[time.Time]] {
	opts = append([]graph.Option{graph.After(a.Nodes().Router)}, opts...)
	return a.Graph().Define(name, func(*graph.Scope) (*reactor.Reactor[time.Time], error) {
		return reactor.New(reactor.Every(time.Hour), func(context.Context, time.Time) error {
			return nil
		}, reactor.Options{}), nil
	}, opts...)
}

func TestGraph_ServerAboveReactor(t *testing.T) {
	t.Run("in the reactors group", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		fixture := fixtureReactor(a, "fixture", graph.In(a.Nodes().Reactors))

		if !slices.Contains(observeRun(t, a), graph.Ref(fixture)) {
			t.Fatalf("Run did not build the reactor %s", fixture.Name())
		}
		if err := serverAlone(buildAsRun(t, a), a.Nodes().Server); err != nil {
			t.Error(err)
		}
	})

	t.Run("outside the reactors group", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		stray := fixtureReactor(a, "stray")
		sys := buildAsRun(t, a, stray)
		wantGuardFails(t, serverAlone(sys, a.Nodes().Server), sys, "stray")
	})
}

func rootDrops(a *app.App, roots []graph.Ref) error {
	n := a.Nodes()
	members, err := a.Graph().Build(n.Reactors)
	if err != nil {
		return fmt.Errorf("Build of %s: %w", n.Reactors.Name(), err)
	}
	empty := len(members.Dependencies()) == 0

	sys, err := a.Graph().Build(roots...)
	if err != nil {
		return fmt.Errorf("Build: %w", err)
	}
	allowed := graph.Drop{Node: n.Server, After: n.Reactors}
	var drops []string
	sawAllowed := false
	for _, d := range sys.Dropped() {
		if empty && d == allowed {
			sawAllowed = true
			continue
		}
		drops = append(drops, fmt.Sprintf("%s's After of %s", d.Node.Name(), d.After.Name()))
	}
	if len(drops) > 0 {
		return layerError(sys, "dropped %s; want every After to order", strings.Join(drops, ", "))
	}
	if empty && !sawAllowed {
		return layerError(sys, "%s's After of the empty %s group was not dropped; want exactly that Drop",
			n.Server.Name(), n.Reactors.Name())
	}
	return nil
}

func TestGraph_RootsDropOnlyTheEmptyReactors(t *testing.T) {
	t.Run("as defined", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		if err := rootDrops(a, runSet(a)); err != nil {
			t.Error(err)
		}
	})

	t.Run("with a reactor", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		fixtureReactor(a, "fixture", graph.In(a.Nodes().Reactors))
		if err := rootDrops(a, runSet(a)); err != nil {
			t.Error(err)
		}
	})

	t.Run("an After of a node not built", func(t *testing.T) {
		a := app.New(configtest.Config(t), io.Discard)
		unbuilt := a.Graph().Value("unbuilt", 0)
		orderer := a.Graph().Value("orderer", 0, graph.After(unbuilt))
		roots := runSet(a, orderer)
		sys, err := a.Graph().Build(roots...)
		if err != nil {
			t.Fatalf("Build: %v", err)
		}
		wantGuardFails(t, rootDrops(a, roots), sys, "orderer's After of unbuilt")
	})
}

func TestRun_BuildFailureExitsOne(t *testing.T) {
	var log, stderr syncBuffer
	a := app.New(configtest.Config(t), &log)
	a.Graph().Replace(a.Nodes().Logger, func(*graph.Scope) (*slog.Logger, error) {
		return nil, errors.New("unavailable")
	})

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if code := a.Run(ctx, &stderr); code != 1 {
		t.Errorf("Run = %d, want 1", code)
	}
	failure := regexp.MustCompile(`^service failed: .*\blogger\b.*unavailable`)
	if got := stderr.String(); !failure.MatchString(got) {
		t.Errorf("stderr = %q, want a service failure naming the logger node and its error", got)
	}
	if got := log.String(); got != "" {
		t.Errorf("log = %q, want nothing logged", got)
	}
}

func TestGraph_SchemaListsEveryRegisteredInventory(t *testing.T) {
	a := app.New(configtest.Config(t), io.Discard)
	sys := buildAsRun(t, a)

	var got []string
	for _, d := range sys.Get(a.Nodes().Schema).Statements().Domains {
		got = append(got, d.Name)
	}
	if want := []string{"chat", "contexts", "data", "items", "search", "uploads"}; !slices.Equal(got, want) {
		t.Errorf("statements registry = %v, want %v", got, want)
	}
}
