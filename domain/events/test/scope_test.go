package events_test

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/go-core/event"

	"github.com/JaimeStill/capstone-mikoshi/domain/events"
)

const contentType = "mikoshi.content.ingested"

var (
	itemID  = uuid.NewV7().String()
	otherID = uuid.NewV7().String()
	catalog = contents{itemID: held, otherID: notHeld}
)

func (l *stream) publishAbout(typ, subject string, when time.Time) event.Event {
	l.t.Helper()
	l.n++
	e := event.Event{
		ID: "e" + strconv.Itoa(l.n), Source: "mikoshi", Type: typ, Subject: subject,
		DataContentType: "application/json", Time: when, Data: []byte(`{"n":` + strconv.Itoa(l.n) + `}`),
	}
	if err := l.broker.Publish(l.t.Context(), e); err != nil {
		l.t.Fatalf("publish %s: %v", typ, err)
	}
	return e
}

func TestRoutes_AnItemReadCarriesTheItemsItsContentsAndItsJobsEvents(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	queuedJob, foreignJob, recordedJob, otherJob := newJob(), newJob(), newJob(), newJob()
	m1 := l.publishAbout(itemType, itemID, at(1))
	l.publishAbout(itemType, otherID, at(2))
	m3 := l.publishAbout(contentType, held, at(3))
	l.publishAbout(contentType, notHeld, at(4))
	b1 := j.queued(queuedJob, profile, held, at(5))
	j.queued(foreignJob, profile, notHeld, at(6))
	b3 := j.append(recordedJob, client.TypeStarted, at(7), nil)
	j.append(otherJob, client.TypeStarted, at(8), nil)
	j.append(otherJob, client.TypeBatch, at(9), nil)
	h, rec := relay(t, l.broker, j.broker, 4, missing(), found(held), missing(), found(held), found(notHeld))

	r := open(t, h, path+"?item="+itemID, "")
	same(t, r.next(), both(l, 1, j, 0), m1)
	same(t, r.next(), both(l, 3, j, 0), m3)
	same(t, r.next(), both(l, 3, j, 1), b1)
	same(t, r.next(), both(l, 3, j, 3), b3)

	l.publishAbout(itemType, otherID, at(10))
	m6 := l.publishAbout(itemType, itemID, at(11))
	same(t, r.next(), both(l, 6, j, 3), m6)
	j.append(otherJob, client.TypeCompleted, at(12), nil)
	j.append(foreignJob, client.TypeStarted, at(13), nil)
	b8 := j.append(recordedJob, client.TypeCompleted, at(14), nil)
	same(t, r.next(), both(l, 6, j, 8), b8)
	r.end()
	lookups(t, rec, queuedJob, held, foreignJob, recordedJob, otherJob)
}

func TestRoutes_AnItemReadIsNarrowedByTypeAndStartsAtTheEnd(t *testing.T) {
	l := newStream(t)
	m1 := l.publishAbout(itemType, itemID, at(1))
	l.publishAbout(ctxType, itemID, at(2))
	h := routes(t, l.broker, 4)

	q := url.Values{"item": {strings.ToUpper(itemID)}, "type": {itemType}}
	r := open(t, h, path+"?"+q.Encode(), "")
	same(t, r.next(), l.cursor(1, "0:0"), m1)
	l.publishAbout(ctxType, itemID, at(3))
	l.publishAbout(itemType, otherID, at(4))
	m5 := l.publishAbout(itemType, itemID, at(5))
	same(t, r.next(), l.cursor(5, "0:0"), m5)
	r.end()

	q.Set("start", events.StartEnd)
	atEnd := open(t, h, path+"?"+q.Encode(), "")
	l.publishAbout(itemType, otherID, at(6))
	m7 := l.publishAbout(itemType, itemID, at(7))
	same(t, atEnd.next(), l.cursor(7, "0:0"), m7)
}

func TestRoutes_StartAtTheEndReadsWhatIsStoredAfterTheReadOpens(t *testing.T) {
	l, j := newStream(t), newJobStream(t)
	job := newJob()
	l.publishAt(itemType, at(1))
	j.append(job, client.TypeStarted, at(2), nil)
	h, rec := relay(t, l.broker, j.broker, 4, found(held), found(held))

	r := open(t, h, path+"?start=end", "")
	m2 := l.publishAt(ctxType, at(3))
	same(t, r.next(), both(l, 2, j, 1), m2)
	b2 := j.append(job, client.TypeBatch, at(4), nil)
	same(t, r.next(), both(l, 2, j, 2), b2)
	r.end()

	own := open(t, h, path+"?start=end&type="+itemType, "")
	m3 := l.publishAt(itemType, at(5))
	same(t, own.next(), both(l, 3, j, 2), m3)
	own.end()

	resumed := open(t, h, path+"?start=end", both(l, 1, j, 1))
	same(t, resumed.next(), both(l, 2, j, 1), m2)
	same(t, resumed.next(), both(l, 2, j, 2), b2)
	same(t, resumed.next(), both(l, 3, j, 2), m3)
	resumed.end()
	lookups(t, rec, job, job)
}

func TestRoutes_StartAtTheEndWithIngestOffWritesTheBunreiHalfAsUnread(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	h := routes(t, l.broker, 4)

	r := open(t, h, path+"?start=end", "")
	second := l.publish(ctxType)
	expect(t, r.next(), l.cursor(2, "0:0"), second)
}

func TestRoutes_RefusesABadItemOrStart(t *testing.T) {
	l := newStream(t)
	l.publish(itemType)
	h := routes(t, l.broker, 4)
	type request struct{ query, last string }
	cases := map[string]request{
		"a malformed item":            {query: "?item=not-a-uuid"},
		"an empty item":               {query: "?item="},
		"two items":                   {query: "?item=" + itemID + "&item=" + otherID},
		"another start":               {query: "?start=begin"},
		"an empty start":              {query: "?start="},
		"an uppercase end":            {query: "?start=END"},
		"two starts":                  {query: "?start=end&start=end"},
		"another start with a cursor": {query: "?start=oldest", last: l.cursor(1, "0:0")},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			if p := problemOf(t, get(h, path+c.query, c.last), http.StatusBadRequest); p.Type == events.ProblemUnknownCursor {
				t.Errorf("problem = %+v, want the plain 400", p)
			}
		})
	}
	if p := problemOf(t, get(h, path+"?item="+uuid.NewV7().String(), ""), http.StatusNotFound); p.Detail != events.ErrItemNotFound.Error() {
		t.Errorf("an unknown item: problem = %+v, want the 404 of an item that does not exist", p)
	}
}
