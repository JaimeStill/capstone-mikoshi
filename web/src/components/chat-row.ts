// What a chat's row shows, apart from the list that draws it, sl-chat-list, so that what fills a
// row needs no page.
// See ../../../docs/client.md

/** A chat as the list shows it: its id, its name, whether it waits for the person, its context's
 * path of names below the root, and when it was last active, as an RFC 3339 string and in words. */
export interface ChatRow {
  id: string;
  name: string;
  waits: boolean;
  path: readonly string[];
  active: string;
  when: string;
}
