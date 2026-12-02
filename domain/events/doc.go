// Package events is the event relay domain layer: it serves the MIKOSHI
// stream to a browser over server-sent events, under web-app-sdk's event
// wire contract, each event a CloudEvents 1.0 JSON-format document
// (go-core's event.EncodeJSON) whose id is the relay cursor a reader
// resumes from. It reads the stream through go-messaging's History alone,
// and imports no other Mikoshi domain.
//
// The relay cursor is <MIKOSHI created>:<sequence>:<BUNREI_JOBS
// created>:<sequence>, each half a position the root cursor package
// writes and reads: the stream's creation time in Unix nanoseconds, as
// History.Info reports it, and a stream sequence. The relay writes the
// BUNREI_JOBS half 0:0, and carries a well-formed one a reader resumes
// from through unchanged. A read without a cursor starts at the stream's
// oldest event, and one with a cursor after its MIKOSHI sequence, with no
// gap and no duplicate. A cursor is refused when it is malformed, when
// its MIKOSHI creation time is not the stream's, so the stream was
// recreated since, or when its sequence is past the stream's last. Each
// read follows the stream as History.Info found it when the read opened,
// so a stream deleted or recreated under a live read ends it, with
// nothing more written, and the reader's reconnect is refused for its
// cursor. A replica serves at most its configured number of reads at
// once.
//
// The package's API:
//
//   - [Service], built by [New] over the stream's History and [Options]:
//     the opening of a read.
//   - [Read], one open read, which [Read.Run] follows and [Read.Close]
//     releases, and [Event], one event it yields.
//   - [Routes]: the HTTP read, GET /events.
//   - [ProblemUnknownCursor]: the problem type of a refused cursor.
//   - [ErrValidation]: a refused type; [ErrUnknownCursor]: a refused
//     cursor; [ErrBusy]: a read past the most reads; [ErrNotReady]: a
//     stream that cannot be described.
package events
