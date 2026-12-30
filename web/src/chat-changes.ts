// What a person changed in the chats in this page, told once the service has it, to whatever lists
// them: a chat made, a message sent to one, one renamed, and one deleted.
// See ../../docs/client.md

/** One change of chat `chat`: it was made, a message reached it, it was renamed to `name`, or it
 * was deleted. */
export type ChatChange =
  | { change: "made" | "sent" | "deleted"; chat: string }
  | { change: "renamed"; chat: string; name: string | null };

/** Tells of the changes: dispatches `change`, a CustomEvent of ChatChange. */
export const chatChanges = new EventTarget();

/** Tells what lists the chats of `change`. */
export function tellChat(change: ChatChange): void {
  chatChanges.dispatchEvent(new CustomEvent<ChatChange>("change", { detail: change }));
}
