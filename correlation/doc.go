// Package correlation gives a command the correlation id its events
// carry, so a consumer can group every event one request caused, and an
// event another event caused its causation id. A domain package that
// emits events calls [RaiseOptions] once per command and passes the result
// to each of the command's raises, or, for a command another service's
// event causes, [CausedBy] with that event; the composition root stamps
// the layer on every event through the recorder, so the per-raise options
// carry the correlation and causation ids alone.
//
// The package exports:
//
//   - [Extension], the extension attribute's name, correlationid, and
//     [Causation], causationid
//   - [ID], the command's correlation id: the id of the request ctx
//     carries, or a fresh version 7 UUID when the command runs outside a
//     request
//   - [RaiseOptions], the event.RaiseOptions that set [Extension] to [ID]
//   - [CausedBy], the event.RaiseOptions of an event another caused: its
//     [Causation] the cause's id, and its [Extension] the cause's own
//     correlation id, or [ID] when the cause carries none
package correlation
