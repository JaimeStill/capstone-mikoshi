// Which part of the page stands where in each layout a person can choose, wide, at the side pane's
// dock, 48rem, and wider, and narrow, below it: one table, which arrangement.css draws and the
// browser tier holds the page to, cell by cell. A layout is a row here and its rules there. The
// parts, their order for Tab and for a screen reader, and what is in them are the same in every
// layout; what a layout leaves out is still on the page, and the sheet shows it to no one. Only the
// setting (layout.ts), the page module, and the entry may import this, which the lint holds.
// See ../../docs/client.md

/** A part of the page: the header, the strip with the ways to the areas, the side pane, and the
 * view the address names. */
export type Part = "header" | "strip" | "pane" | "view";

/** Where the parts stand in one layout at one width. */
export interface Arrangement {
  /** The page's rows from the top down, each one's parts from the inline start. */
  rows: readonly (readonly Part[])[];
  /** Where the list of all chats stands while its area is open. */
  chats: "pane" | "view";
  /** Which of a context's own parts stand: its tabs, the way to the list of all chats under them,
   * and the list of its own chats. */
  context: { tabs: boolean; allChats: boolean; ownChats: boolean };
}

/** Each layout's arrangement, by its name in Settings, wide and narrow. */
export const ARRANGEMENTS = {
  standard: {
    wide: {
      rows: [["header"], ["pane", "view"]],
      chats: "view",
      context: { tabs: true, allChats: true, ownChats: true },
    },
    narrow: {
      rows: [["header"], ["view"]],
      chats: "view",
      context: { tabs: true, allChats: true, ownChats: true },
    },
  },
  places: {
    wide: {
      rows: [["header"], ["strip", "pane", "view"]],
      chats: "pane",
      context: { tabs: false, allChats: false, ownChats: false },
    },
    narrow: {
      rows: [["header"], ["view"], ["strip"]],
      chats: "view",
      context: { tabs: false, allChats: false, ownChats: false },
    },
  },
} as const satisfies Record<string, Record<"wide" | "narrow", Arrangement>>;

/** A layout's name. */
export type Layout = keyof typeof ARRANGEMENTS;

/** The layouts' names, in the order Settings offers them. */
export const LAYOUTS = Object.keys(ARRANGEMENTS) as Layout[];
