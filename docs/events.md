# Events

The `domain/events` package relays the `MIKOSHI` stream, merged with the events of Mikoshi's jobs
in Bunrei's `BUNREI_JOBS` stream while ingest is on, to a browser: `GET /api/events` serves
web-app-sdk's event wire contract (`web-app-sdk/docs/events.md`, "Wire contract") over
server-sent events, through go-web-sdk's `EventStream`. A read follows each stream through
go-messaging's `History`: first the events the stream held when the read opened, then each one as
it is stored.

## The read

| Request | What it carries |
|---------|-----------------|
| `type` query parameter | One per event type the read is limited to, such as `type=mikoshi.context.created`; none reads every type |
| `item` query parameter | The id of the item the read is limited to ([An item's read](#an-items-read)); none reads every item's |
| `start` query parameter | `end` starts the read after each stream's last event as it opens ([Where a read starts](#where-a-read-starts)); none starts at each stream's oldest event |
| `Last-Event-ID` header | The cursor the read resumes after, whatever the `start`; none reads from where `start` says |

The read answers 200 with `text/event-stream`. Each event's `id:` is its cursor
([The cursor](#the-cursor)) and its `data:` the event's CloudEvents 1.0 JSON-format document
(go-core's `event.EncodeJSON`): the context attributes and the extensions as top-level members,
and the payload as `data`, or `data_base64` when it isn't JSON. The relay writes no `event:`
field.

A type in `MIKOSHI`'s `mikoshi` prefix becomes a subject filter on that stream's consumer, since
its subjects are the event types. A type in the `bunrei` block's `nats.prefix`, `bunrei.job`,
such as `bunrei.job.queued`, is checked against each `BUNREI_JOBS` event's type in the relay,
since that stream's subjects are its jobs. A type in neither names no event, so a read of such
types alone yields nothing. A read whose types name no `MIKOSHI` event doesn't follow
`MIKOSHI`, and one whose types name none of Bunrei's doesn't follow `BUNREI_JOBS`.

The parameters combine: a read of an item from the end, limited to some types, carries the item's
events of those types stored after it opened.

A read lasts until its request ends, the service drains, or a stream it follows is deleted or
recreated under it. In each case the relay ends the response with nothing more written: no
closing or `error` event. A read returns as soon as the drain begins, so a drain with live reads
exits 0.

## An item's read

A read with `item` carries only the item's events: the `MIKOSHI` events whose subject is the
item's id, such as `mikoshi.item.created`, or its content's SHA-256, such as
`mikoshi.content.ingested`, and the `BUNREI_JOBS` events of Mikoshi's jobs over that content
([Mikoshi's jobs](#mikoshis-jobs)): a job whose ingest record is of the content, or whose
`bunrei.job.queued` names it. The relay keeps these subjects, and the job's content, in the read;
`type` narrows them as it narrows any read, and such a read also remembers, as foreign, each job
whose ingest record is of other content. The relay finds the item's content when the read opens,
through the `Items` lookup the composition root wires to the `items` domain, and an event that
names the item in its data alone, such as a `mikoshi.context.item.added` whose subject is the
context, isn't the item's. The id is matched in its canonical form, so an uppercase id reads the
same events.

## Where a read starts

A read without a cursor starts at each stream's oldest event, so it replays what the streams
keep. With `start=end` it starts after each stream's last event as the read opens: each half of
its first cursor is the stream's last sequence, as `History.Info` reports it, and it carries only
the events stored after it opened. With ingest on, the `BUNREI_JOBS` half is that stream's last
sequence even when the read's types don't follow it.

A `Last-Event-ID` overrides `start`, so a reader that keeps `start=end` in its URL resumes from its
cursor when it reconnects, with no gap, and starts at the end only when it has no cursor.

## The merge

Each stream keeps its order. When both streams have an event ready, the one whose CloudEvents
`time` is earlier goes first, and `MIKOSHI`'s on a tie. The events each stream held when the read
opened are all ready, so a read of stored events interleaves them by time throughout; once a
stream is past them, an event goes as soon as it is stored, unless the other stream has an
earlier one ready.

## Mikoshi's jobs

A `BUNREI_JOBS` event belongs to the job its `correlationid` names. The relay sends a job's
events only when the job is Mikoshi's:

- an ingest record names it as its `job_id`, which
  [`0037_ingest_job`](../data/migrations/0037_ingest_job.up.sql) indexes; or
- its `bunrei.job.queued` data names the `sha256` of content an item holds and Mikoshi's
  profile, the `ingest` block's `profile`. Bunrei appends `queued` before the transaction that
  records the job commits, so this is how a read finds a job that new.

A read remembers each job it matched and each job whose `queued` it found foreign, so it passes
or drops their later events without a query. A job whose `queued` the read didn't see, such as
one that began before the read's cursor, is looked up by its ingest record at each event until it
matches. The relay looks up ingest records and held content through its own statements,
[`find_job.sql`](../domain/events/statements/find_job.sql) and
[`find_content.sql`](../domain/events/statements/find_content.sql). It reads a `queued` for the
match even when the read's types leave `queued` out. A foreign job's events are never sent.

## The cursor

A cursor is `<MIKOSHI created>:<sequence>:<BUNREI_JOBS created>:<sequence>`. Each half is a
position the root `cursor` package writes and reads: the stream's creation time in Unix
nanoseconds, as `History.Info` reports it, and a stream sequence, each in decimal. Each event's
cursor carries both halves as they stand after it: the sequence of the last event the read sent
from each stream.

A read with a cursor starts after each half's sequence, so a reconnect sees no gap and no
duplicate on either stream. A `BUNREI_JOBS` half of `0:0` reads that stream from its oldest event,
and the read's cursors then carry the stream's creation time. The creation time is what tells a
reconnect that a stream was recreated and its sequences started again.

With ingest on, a read whose types name none of Bunrei's doesn't follow `BUNREI_JOBS`, but it still
checks the cursor's `BUNREI_JOBS` half against that stream and carries it through; a `0:0` half, or
no cursor, comes through as the stream's creation time with sequence 0. With ingest off, see
[Ingest off](#ingest-off).

## Refusals

Every refusal is a problem response, sent before the stream opens.

| Status | Problem type | When |
|--------|--------------|------|
| 400 | `urn:standards-lab:problem:unknown-cursor` | The cursor is malformed, or either half names a creation time that isn't its stream's or a sequence past its stream's last; with ingest off, only the `MIKOSHI` half is checked |
| 400 | `about:blank` | A `type` isn't an event type go-messaging can filter on (`CheckType`) |
| 400 | `about:blank` | `item` isn't a UUID, `start` is anything but `end`, even with a `Last-Event-ID`, or either is empty or given twice |
| 404 | `about:blank` | No item has the `item` id |
| 503 | `about:blank` | The replica already serves `max_reads` reads, or `History.Info` fails for `MIKOSHI` or, with ingest on, `BUNREI_JOBS`, because its broker isn't ready, whatever the read's types |

A stream, `MIKOSHI` or `BUNREI_JOBS`, recreated or deleted under a live read ends the read with
nothing more written, and the reader's reconnect gets the unknown-cursor 400; web-app-sdk's adapter
then starts over without a cursor. A read that has caught up and waits for its next event ends
too, within a few seconds of the recreation or of its broker's reconnect, since go-messaging's
`nats` follow pulls with a five-second expiry and a one-second heartbeat. A reconnect while a
broker isn't ready gets the 503 and retries.

## Ingest off

With no `bunrei` base URL there is no `bunrei jobs` node, and the relay serves `MIKOSHI` alone. It
writes every cursor's `BUNREI_JOBS` half as `0:0`, whatever well-formed half the request's cursor
carried. Once ingest is on, a `0:0` half reads `BUNREI_JOBS` from its oldest event; only Mikoshi's
jobs pass, so a reader loses none of their events.

## Configuration

The `events` block is the relay's policy, fixed at startup. Its field has a
`MIKOSHI_EVENTS_<FIELD>` override, `MIKOSHI_EVENTS_MAX_READS`.

| Field | Default | Meaning |
|-------|---------|---------|
| `max_reads` | 128 | The most reads of `GET /api/events` one replica serves at once; the next read gets a 503 |

Startup refuses a `max_reads` that isn't positive. The default is set from the relay's latency
([The relay's latency](#the-relays-latency)).

## The relay's latency

The relay is the browser's one transport for events, so its extra hop is measured: the time from
an event's publish onto `MIKOSHI` to its receipt by each open read. The integration tier's
`TestRelay_MeasuresLatencyFromPublishToReceiptByConcurrency` runs only when
`MIKOSHI_INTEGRATION_RELAY` is set. For each of 1, 16, 64, and 128 concurrent reads it starts its
own service process, opens that many reads of `GET /api/events?type=mikoshi.relay.measured&start=end`,
publishes 100 events of that type onto `MIKOSHI` through go-messaging's NATS broker, 20 ms apart,
and logs the p50, p95, and p99 of every read's latency from just before each publish to the event's
decoded receipt, with the reads refused. A service process takes `max_reads` from its environment,
so the measurement runs with `MIKOSHI_EVENTS_MAX_READS` raised for 128 reads to open:

```sh
COMPOSE_PROJECT_NAME=mikoshi-integration COMPOSE_PROFILES=integration \
  docker compose up -d --wait --build postgres-integration seaweedfs-integration nats-integration
MIKOSHI_INTEGRATION_RELAY=1 MIKOSHI_EVENTS_MAX_READS=256 \
  go test -count=1 -tags integration -run TestRelay_MeasuresLatency -v ./integration/
```

Measured on 2026-12-02 at `90e5e65` with this measurement added, on an Intel Core Ultra 9 185H
(22 threads, 30 GiB) under Linux 7.2, against the integration stack's compose services in Docker
29.9 (NATS 2.15.3 with JetStream on tmpfs, PostgreSQL, SeaweedFS), the service built by the tier
with the race detector, on Go 1.27.4. Every read received every event, and none was refused. The
table is the first of three runs; the other two stayed within 0.1 ms at p50 and p95 and 0.8 ms at
p99.

| Concurrent reads | p50 | p95 | p99 |
|------------------|-----|-----|-----|
| 1 | 0.68 ms | 1.08 ms | 1.18 ms |
| 16 | 0.94 ms | 1.42 ms | 2.44 ms |
| 64 | 1.27 ms | 1.95 ms | 3.14 ms |
| 128 | 1.84 ms | 2.78 ms | 3.79 ms |

A live view stays live while an event reaches it within about 250 ms, the delay past which a
change on screen reads as lagging its cause. The p95 at 128 reads is about a hundredth of that,
so `max_reads` is 128, the highest concurrency measured; at the former default of 64, the 128
level opened 64 reads and refused 64. The latency grows by about 1 ms of p95 from 1 read to 128,
so the limit isn't the relay's hop; it bounds the reads one replica holds open, and a higher one
waits on a measurement past 128.
