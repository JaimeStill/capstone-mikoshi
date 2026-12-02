// Package cursor writes and reads a position in Mikoshi's MIKOSHI stream
// as the text a reader of the stream is handed back to resume from:
// <created>:<sequence>, the stream's creation time in Unix nanoseconds
// and a stream sequence, each in decimal. The creation time is what
// go-messaging's History.Info reports, so a reader holding a position can
// tell, once the stream is recreated and its sequences start again, that
// the sequence no longer names the event it was given for. The chat
// history tool's cursor is a Position, and a reader whose own cursor
// begins with one writes and reads that part through this package.
//
// The package exports:
//
//   - [Position], a stream's creation time and a sequence in it, and its
//     String, the <created>:<sequence> text
//   - [Parse], which reads a Position back from that text, refusing any
//     other with an error wrapping [ErrMalformed]
//   - [Position.Of], whether a Position was taken in the stream whose
//     creation time is given
package cursor
