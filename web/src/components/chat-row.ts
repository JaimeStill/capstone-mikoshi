// What a chat's row shows, and the row of something said in one, apart from the list that draws
// them, sl-chat-list, so that what fills a row needs no page.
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

/** Something said as the list shows it: its chat's id and name, the number of the turn that holds
 * it, its chat's context's path of names below the root, when it was said, as an RFC 3339 string
 * and in words, who said it, and a passage of it as plain text. */
export interface SaidRow {
  id: string;
  turn: number;
  name: string;
  path: readonly string[];
  at: string;
  when: string;
  role: "user" | "assistant";
  passage: string;
}
