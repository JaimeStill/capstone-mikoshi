//go:build integration

package integration_test

import (
	"context"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"

	"github.com/JaimeStill/capstone-mikoshi/domain/events"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

const (
	measuredType     = integration.EventPrefix + ".relay.measured"
	measuredEvents   = 100
	measuredInterval = 20 * time.Millisecond
	measuredSettle   = 30 * time.Second
)

var measuredLevels = []int{1, 16, 64, 128}

type receipt struct {
	id string
	at time.Time
}

type measuredRead struct {
	res      *http.Response
	stop     context.CancelFunc
	receipts []receipt
}

func (r *measuredRead) receive(done func()) {
	defer done()
	dec := sse.NewDecoder(r.res.Body)
	for len(r.receipts) < measuredEvents {
		got, err := dec.Next()
		if err != nil {
			return
		}
		at := time.Now()
		e, err := event.DecodeJSON(got.Data)
		if err != nil || e.Type != measuredType {
			continue
		}
		r.receipts = append(r.receipts, receipt{id: e.ID, at: at})
	}
}

func openMeasured(t *testing.T, svc *integration.Service, n int) ([]*measuredRead, int) {
	t.Helper()
	q := url.Values{"type": {measuredType}, "start": {events.StartEnd}}
	var (
		mu      sync.Mutex
		opened  []*measuredRead
		refused int
		wg      sync.WaitGroup
	)
	for range n {
		wg.Go(func() {
			ctx, cancel := context.WithCancel(context.Background())
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, svc.URL()+"/api/events?"+q.Encode(), nil)
			if err != nil {
				cancel()
				t.Error(err)
				return
			}
			req.Header.Set("Accept", "text/event-stream")
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				cancel()
				t.Errorf("GET /api/events: %v", err)
				return
			}
			mu.Lock()
			defer mu.Unlock()
			if res.StatusCode != http.StatusOK {
				_ = res.Body.Close()
				cancel()
				refused++
				return
			}
			opened = append(opened, &measuredRead{res: res, stop: cancel})
		})
	}
	wg.Wait()
	t.Cleanup(func() {
		for _, r := range opened {
			r.stop()
			_ = r.res.Body.Close()
		}
	})
	return opened, refused
}

func percentile(sorted []time.Duration, p int) time.Duration {
	if len(sorted) == 0 {
		return 0
	}
	rank := (p*len(sorted) + 99) / 100
	return sorted[max(rank, 1)-1]
}

func TestRelay_MeasuresLatencyFromPublishToReceiptByConcurrency(t *testing.T) {
	if os.Getenv(integration.RelayEnv) == "" {
		t.Skipf("%s is not set; set it to run the relay measurement", integration.RelayEnv)
	}
	for _, n := range measuredLevels {
		t.Run(strconv.Itoa(n), func(t *testing.T) {
			svc := integration.Start(t, integration.Options{})
			b := integration.Broker(t)
			reads, refused := openMeasured(t, svc, n)

			var wg sync.WaitGroup
			for _, r := range reads {
				wg.Add(1)
				go r.receive(wg.Done)
			}

			published := make(map[string]time.Time, measuredEvents)
			for i := range measuredEvents {
				e := event.Event{
					ID: uuid.NewV7().String(), Source: "integration-harness", Type: measuredType,
					Subject: strconv.Itoa(i), DataContentType: "application/json", Data: []byte(`{}`),
				}
				ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
				at := time.Now()
				e.Time = at
				err := b.Publish(ctx, e)
				cancel()
				if err != nil {
					t.Fatalf("publish %s: %v", e.ID, err)
				}
				published[e.ID] = at
				time.Sleep(measuredInterval)
			}

			received := make(chan struct{})
			go func() {
				wg.Wait()
				close(received)
			}()
			select {
			case <-received:
			case <-time.After(measuredSettle):
				for _, r := range reads {
					r.stop()
				}
				<-received
			}

			var latencies []time.Duration
			for _, r := range reads {
				for _, got := range r.receipts {
					if at, ok := published[got.id]; ok {
						latencies = append(latencies, got.at.Sub(at))
					}
				}
			}
			slices.Sort(latencies)
			missed := len(reads)*measuredEvents - len(latencies)
			t.Logf("measurement: %d concurrent reads (%d opened, %d refused), %d events %s apart: p50 %s, p95 %s, p99 %s over %d receipts, %d missed",
				n, len(reads), refused, measuredEvents, measuredInterval,
				percentile(latencies, 50).Round(10*time.Microsecond), percentile(latencies, 95).Round(10*time.Microsecond), percentile(latencies, 99).Round(10*time.Microsecond),
				len(latencies), missed)
		})
	}
}
