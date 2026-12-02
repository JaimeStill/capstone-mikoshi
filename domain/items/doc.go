// Package items is the items domain layer: Mikoshi's unit of work that
// contexts hold, served under /api/items as a record create, a read by id,
// a paged read of every item, and a delete by id, created from a completed
// upload by the Complete function the composition root hands go-web-sdk's
// upload handler, and created as an analysis by a caller of the service. It
// owns the references that place items in explicit contexts, served under
// /api/contexts/{id}/items/{item}, and the paged read of the items a
// context covers, under /api/contexts/{id}/items, and resolves a context
// through the contexts service, which imports nothing from it. An item is a
// named entry over a blob: content-keyed bytes, kept in the object store at
// sha256/<hex> and shared by every item with that digest. An item is a
// file, from a completed upload; a record, from a posted JSON body stored
// byte for byte as application/json; or an analysis, from content a caller
// derived, a saved chat answer or an extraction, under the media type the
// caller gives. A file takes the media type docproc's route package gives
// its content and name, or the upload's own when docproc gives
// application/octet-stream. An item's route and kind are docproc's route package's output for
// its whole content, and its duration, in seconds, is the one ingest read
// from docproc's media metadata: an item created over content whose ingest
// completed under the service's processing profile carries it from
// creation, and ingest fills it on every item over the content when the
// ingest completes, null until then. Each read, the creates, and the
// covered read carry the item's ingest: its content's state under the
// processing profile the service is built with, read from the ingest
// records, and pending when ingest has recorded none or the service has no
// profile, ingest off.
//
// An analysis keeps its origin in a row of its own, created in the
// transaction that creates the item and deleted with it by cascade: the
// context and chat session it was made in, the model that served it, its
// citations in the chat citations' shape, and, for a saved answer, the
// turn's number, the person's messages, and the system prompt; for an
// extraction, its instruction and schema; or, for a bound analysis, the
// target context its sub-agent ran over, its instruction, the system
// prompt, and the facts of the approval that let it run. The contexts,
// session, and cited items are plain values, so deleting any of them
// leaves the analysis whole. The create places the analysis by reference
// in its home, a bound analysis's target or any other's context, in the
// same transaction, when the home is explicit; under a query context it
// places nothing. The read by id presents an analysis with its
// origin; the paged reads leave the origin out.
//
// A blob row is written pending, then its object, then the row is marked
// available, in the transaction that creates the item over it; content
// whose row is available is not written again, and its item is created in
// the transaction that locks the row, so a reclaimer that locks the row
// to remove the content meets the item. A create that finds the row
// pending, its own or one left behind, writes the object again, and one
// that finds the row gone when it marks it starts over. A row left pending
// past a stale age is removed by the [PendingReclaimer] go-database's
// sweeper runs: it locks the row, skipping one a create holds, deletes the
// object while it holds the lock, then the row, so a create that touches
// the row meanwhile waits and starts over, and one that touched it first
// made it fresh, and the reclaimer passes it by.
//
// Deleting an item deletes its references with it, in one transaction that
// first moves its blob's update time to now; the blob and its object stay.
// Available content that no item has named past a stale age is removed by
// the [OrphanReclaimer], by the same protocol as the pending rows: it locks
// the row, deletes the object while it holds the lock, then the content's
// source occurrences, keyed by the blob's SHA-256 as their input, with
// their sources by cascade, the chunks no remaining source's text names,
// the embeddings no remaining chunk's text names, the content's ingest
// records under every profile, and the row. A create over the content
// meanwhile waits on the lock and starts over, writing the object again, or
// touched the row first, and the reclaimer passes it by.
//
// [Service.Hold] lets another domain's write keyed by a content respect
// the blob protocol: in the writer's transaction it touches the content's
// blob row, as a create does, locking it until the transaction ends, and
// reports whether the content is available. [Service.Open] streams the
// content from the object store.
//
// A file create is idempotent on its upload's id, which the item keeps
// under a unique constraint, so a repeated or overlapping completion
// returns the item the first created. A file item's identity is its
// content and name: a completion whose SHA-256 and name match another
// upload's file item returns that item, creates none, and reports the
// match, read in the transaction that holds the content's blob row and
// guarded by a unique index on the file items' SHA-256 and name. A record
// or an analysis create is idempotent on nothing.
//
// A context covers the items referenced in every explicit context of its
// subtree and the items each query context of the subtree selects from
// every item. Each query context's filter is read over the list read, its
// matches gathered page by page, and the covered read pages the items
// that either set holds, each once, in creation order. [Service.Scope]
// collects that set whole, narrowed by filters over the covered read's
// fields, type, route, kind, duration, and created_at, for a search to
// scope its chunks to. The list read's field contract less its key is
// [FilterFields], which the composition root hands the contexts service
// to check a filter against.
//
// A reference is a row naming one explicit context and one item, placed
// and withdrawn idempotently, and read to learn whether an item is placed
// in a context. Its context's kind never changes, so a
// reference reads the context before it writes and takes no tree lock: a
// context deleted between the two fails the reference's foreign key, and
// one deleted after it takes the reference with it, by the cascade from
// the context.
//
// Each command that changes an item or a reference emits one event
// through the recorder the service is built with, in the transaction that
// makes the change: a create emits [ItemCreated] about the item, with an
// analysis's origin less its prompt text, messages, instruction, and
// schema, its target and approval included, an analysis create that
// places its analysis then [ContextItemAdded] about the context, a delete
// [ItemDeleted] about the item, and a placing or a withdrawing
// [ContextItemAdded] or [ContextItemRemoved] about the context. A command
// that is refused, fails, or changes nothing emits none: a completion
// that returns an existing item, a reference already in place or not in
// place, and the references a delete removes with its item. The
// reclaimers emit nothing.
//
// The package's API:
//
//   - [Service], built by [New] over a [Recorder] and the ingest profile:
//     the reads, the covered read, the covered set a search scopes to, the
//     file create, the record create, the analysis create, the delete, the
//     reference's read, placing, and withdrawing, and the content's hold
//     and open.
//   - [Recorder]: the recorder the layer emits its events through.
//   - [ItemCreated] and [ItemDeleted], with [ItemData], its [OriginData],
//     and [ItemDeletedData], each about the item's id, and
//     [ContextItemAdded] and [ContextItemRemoved], with [ReferenceData],
//     each about the context's id: the events the commands emit.
//   - [PendingReclaimer], from [Service.PendingReclaimer]: the pending
//     blobs' go-database sweep.Reclaimer.
//   - [OrphanReclaimer], from [Service.OrphanReclaimer]: the orphaned
//     blobs' go-database sweep.Reclaimer.
//   - [FilterFields]: the field contract a query context's filter is
//     checked against.
//   - [Routes] and [ReferenceRoutes]: the route groups the composition
//     root mounts.
//   - [Completion]: the upload handler's Complete function.
//   - [Item] and [Type] with [TypeFile], [TypeRecord], and [TypeAnalysis]:
//     the read shape and the item types.
//   - [Origin], with [Citation], [Occurrence], [ChunkKey], [Span], and
//     [Approval]: an analysis's origin as the read by id presents it.
//   - [CreateFile], [CreateRecord], and [CreateAnalysis]: the create
//     commands' inputs, each validating itself.
//   - [ErrValidation]: a refused input, a 400.
//   - [ErrContextNotFound] and [ErrItemNotFound]: a reference's unknown
//     context or item, a 404; [ErrNotPlaced]: a reference's read of an
//     item not placed in the context, a 404; [ErrQueryContext]: a reference
//     to a query context, a 409.
package items
