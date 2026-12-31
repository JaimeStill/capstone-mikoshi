// What a person changed in the contexts in this page, told once the service has it, to whatever
// shows them: a context made, one renamed or moved, and one deleted.
// See ../../docs/client.md

import type { Context } from "./domains/contexts.ts";

/** One change: `context` was made, as asked for at the address `from`; it was renamed or moved,
 * as the service answered it; or `deleted` was deleted, which was beneath `parent`, as
 * asked for at the address `from`. */
export type ContextChange =
  | { change: "made"; context: Context; from: string }
  | { change: "changed"; context: Context }
  | { change: "deleted"; deleted: string; parent: string; from: string };

/** Tells of the changes: dispatches `change`, a CustomEvent of ContextChange. */
export const contextChanges = new EventTarget();

/** Tells what shows the contexts of `change`. */
export function tellContext(change: ContextChange): void {
  contextChanges.dispatchEvent(new CustomEvent<ContextChange>("change", { detail: change }));
}
