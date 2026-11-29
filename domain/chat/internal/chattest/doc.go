// Package chattest holds the chat package's test helpers that more than
// one of its test packages uses: the tests beside export_test.go, which
// reach the AddTool hook, and the tests in domain/chat/test. It builds a
// chat service over sqlate's scripted driver and an agent endpoint over
// go-ai's aitest, and scripts the driver's responses to the statements an
// answer runs.
//
// The package exports:
//
//   - [Service] and [ServiceWith]: a service over a scripted driver, with
//     [Policy] or given options
//   - [AgentPolicy], [RecordingPolicy], and [EndpointPolicy]: options
//     whose agent is a scripted completions endpoint, the first two
//     replying with [TextReply] and [ToolReply], whose calls are each a
//     [ModelCall], in order, and [Requests] and [ChatRoute], the
//     endpoint's record of what it was sent, whose [Roles] it reads
//   - the scripted responses: [Affected], [EventWritten], [SessionRows]
//     over [SessionColumns], [TurnRows], [QueuedRows] of [Queued] and
//     [Interrupting] messages, [PendingRows], [PathRows] of each
//     [StepRule], and [RuleRows], and an answer's statements in order,
//     [Begun], [Read], [Claimed], [Waiting], [Released], [Committed],
//     [Stopped], and [Opened], which [Script] joins
//   - [BeginAnswer], [ResumeAnswer], and [Answer]: an answer begun or
//     resumed on [SessionID], and its run's events, which [Names] and
//     [Started] read
//   - [SameOps], [CallsTo], and [WantTakenWithTheirTurns]: assertions on
//     the driver's recorded calls
//   - the fixed ids, times, and paths the scripts share, and [Asked], the
//     pending read they wait on
package chattest
