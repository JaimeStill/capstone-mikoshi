# Events

The `domain/events` package relays the `MIKOSHI` stream to a browser: `GET /api/events` serves
web-app-sdk's event wire contract (`web-app-sdk/docs/events.md`, "Wire contract") over
server-sent events, through go-web-sdk's `EventStream`. A read follows the stream through
go-messaging's `History`: first the events the stream holds, then each one as it is stored.

## The read

| Request | What it carries |
|---------|-----------------|
| `type` query parameter | One per event type the read is limited to, such as `type=mikoshi.context.created`; none reads every type |
| `Last-Event-ID` header | The cursor the read resumes after; none reads from the stream's oldest event |

The read answers 200 with `text/event-stream`. Each event's `id:` is its cursor
([The cursor](#the-cursor)) and its `data:` the event's CloudEvents 1.0 JSON-format document
(go-core's `event.EncodeJSON`): the context attributes and the extensions as top-level members,
and the payload as `data`, or `data_base64` when it isn't JSON. The relay writes no `event:`
field. Each `type` becomes a subject filter on the stream's consumer, since the stream's
subjects are the event types. A type outside the stream's `mikoshi` prefix names no `MIKOSHI`
event, so a read of such types alone yields nothing.

A read lasts until its request ends, the service drains, or the stream is deleted or recreated
under it. In each case the relay ends the response with nothing more written: no closing or
`error` event. A read returns as soon as the drain begins, so a drain with live reads exits 0.

## The cursor

A cursor is `<MIKOSHI created>:<sequence>:<BUNREI_JOBS created>:<sequence>`. Each half is a
position the root `cursor` package writes and reads: the stream's creation time in Unix
nanoseconds, as `History.Info` reports it, and a stream sequence, each in decimal. The relay
writes the `BUNREI_JOBS` half as `0:0`. A cursor a reader resumes from may carry `0:0` or a
well-formed position there; the relay carries it through unchanged into every cursor the read
writes.

A read with a cursor starts after the cursor's `MIKOSHI` sequence, so a reconnect sees no gap
and no duplicate. The creation time is what tells a reconnect that the stream was recreated
and its sequences started again.

## Refusals

Every refusal is a problem response, sent before the stream opens.

| Status | Problem type | When |
|--------|--------------|------|
| 400 | `urn:standards-lab:problem:unknown-cursor` | The cursor is malformed, its `MIKOSHI` creation time isn't the stream's, or its sequence is past the stream's last |
| 400 | `about:blank` | A `type` isn't an event type go-messaging can filter on (`CheckType`) |
| 503 | `about:blank` | The replica already serves `max_reads` reads, or `History.Info` fails because the broker isn't ready |

A stream recreated under a live read ends the read, and the reader's reconnect gets the
unknown-cursor 400; web-app-sdk's adapter then starts over without a cursor. A reconnect while
the broker isn't ready gets the 503 and retries.

## Ingest off

The relay serves `MIKOSHI` alone, and writes the `BUNREI_JOBS` half as `0:0`, whether or not
ingest is on.

## Configuration

The `events` block is the relay's policy, fixed at startup. Its field has a
`MIKOSHI_EVENTS_<FIELD>` override, `MIKOSHI_EVENTS_MAX_READS`.

| Field | Default | Meaning |
|-------|---------|---------|
| `max_reads` | 64 | The most reads of `GET /api/events` one replica serves at once; the next read gets a 503 |

The default is provisional: `signal-flow` tunes it from its latency measure. Startup refuses a
`max_reads` that isn't positive.
