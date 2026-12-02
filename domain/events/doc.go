// Package events is the event relay domain layer: it serves the MIKOSHI
// stream, merged with the events of Mikoshi's jobs in Bunrei's BUNREI_JOBS
// stream while ingest is on, to a browser over server-sent events, under
// web-app-sdk's event wire contract, each event a CloudEvents 1.0
// JSON-format document (go-core's event.EncodeJSON) whose id is the relay
// cursor a reader resumes from. It reads each stream through
// go-messaging's History, finds Mikoshi's jobs in the database through its
// own statements, and imports no other Mikoshi domain.
//
// The relay cursor is <MIKOSHI created>:<sequence>:<BUNREI_JOBS
// created>:<sequence>, each half a position the root cursor package
// writes and reads: the stream's creation time in Unix nanoseconds, as
// History.Info reports it, and a stream sequence. A read without a cursor
// starts at each stream's oldest event, or, from the end, after each
// stream's last event as the read opens, and one with a cursor after each
// half's sequence, from the end or not, with no gap and no duplicate; a BUNREI_JOBS half of 0:0
// starts at that stream's oldest event. Each stream keeps its order, and
// when both have an event ready the earlier time goes first, MIKOSHI's on
// a tie. Each event's cursor carries both halves as they stand after it.
// A cursor is refused when it is malformed, or when either half names
// another creation time than its stream's, so the stream was recreated
// since, or a sequence past the stream's last; with ingest off, only the
// MIKOSHI half is checked. Each read follows each stream as History.Info
// found it when the read opened, so a stream deleted or recreated under a
// live read ends it, with nothing more written, and the reader's reconnect
// is refused for its cursor. With ingest on, a read whose types name none
// of Bunrei's checks the BUNREI_JOBS half all the same and carries it
// through, a 0:0 half as the stream's creation time and sequence 0. With
// ingest off, a read writes the BUNREI_JOBS half as 0:0, whatever half its
// cursor carried, so a later read with ingest on starts at that stream's
// oldest event.
//
// A Bunrei job's events are relayed only when the job is Mikoshi's: an
// ingest record names it, or its bunrei.job.queued names the SHA-256 of
// content an item holds under Mikoshi's processing profile. A read
// remembers the jobs it has matched, and the jobs whose queued it found
// foreign.
//
// A read limited to an item carries only the events whose subject is the
// item's id or its content's SHA-256, and the events of Mikoshi's jobs over
// that content. It finds the content through [Items], which the
// composition root wires to the items domain.
//
// The package's API:
//
//   - [Service], built by [New] over the database, the MIKOSHI stream's
//     History, and [Options], which carries [Jobs], the job stream, and
//     [Items], the item lookup: the opening of the read a [Request] asks
//     for, from the end under [StartEnd].
//   - [Read], one open read, which [Read.Run] follows and [Read.Close]
//     releases, and [Event], one event it yields.
//   - [Routes]: the HTTP read, GET /events.
//   - [ProblemUnknownCursor]: the problem type of a refused cursor.
//   - [ErrValidation]: a refused type, item id, or start;
//     [ErrItemNotFound]: an item that does not exist; [ErrUnknownCursor]: a
//     refused cursor; [ErrBusy]: a read past the most reads; [ErrNotReady]: a
//     stream that cannot be described.
package events
