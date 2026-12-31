// The files of a context's view, as a person finds them on the page: the rows of its files and of
// the uploads that failed, by their words, and the buttons that a failed upload's row has.

import { until } from "@standards-lab/web-tooling/browser.js";
import type { Page } from "@standards-lab/web-tooling/browser.js";

/** The context view's list. */
export const ITEMS_LIST = `document.querySelector("main > app-context .context-items")`;
/** The list's pager, there while it has files. */
export const PAGER = `document.querySelector("main .context-items > sl-pagination")`;
/** What the pager itself draws: its summary and its controls. */
export const PAGER_PARTS = `${PAGER}.shadowRoot`;

/** The rows of the files. */
export const FILE_ROWS = `[...document.querySelectorAll("main .context-items .file-row")]`;
/** The rows of the failed uploads. */
export const FAILED_ROWS = `[...document.querySelectorAll("main .failed-uploads > li")]`;

/** Whether the list has been read: its files, or why there are none. */
export const LISTED = `(${FILE_ROWS}.length > 0 ||
  document.querySelector("main .context-items .list-empty") !== null) &&
  !${ITEMS_LIST}.ariaBusy`;

/** What a row says: its name; its status and that status's hue, each empty without one; and its
 * quiet parts. */
export interface ShownRow {
  id: string;
  name: string;
  status: string;
  hue: string;
  quiet: string[];
}

const SAYS = `(row) => {
  const words = (it) => {
    const paths = [...it.querySelectorAll("sl-context-path")].map((path) => path.text);
    return (it.textContent + paths.join(" ")).replace(/\\s+/g, " ").trim();
  };
  const status = row.querySelector(".row-status");
  return {
    id: row.dataset.key ?? row.querySelector("[data-key]").dataset.key,
    name: words(row.querySelector(".row-name")),
    status: status ? words(status) : "",
    hue: /row-status-(\\w+)/.exec(status?.className ?? "")?.[1] ?? "",
    quiet: [...row.querySelectorAll(".row-part")].map(words),
  };
}`;

/** The files the list shows, once it has been read. */
export async function shownFiles(page: Page): Promise<ShownRow[]> {
  await until(page, LISTED);
  return page.evaluate(`${FILE_ROWS}.map(${SAYS})`);
}

/** The failed uploads the list shows. */
export const shownFailed = (page: Page): Promise<ShownRow[]> =>
  page.evaluate(`${FAILED_ROWS}.map(${SAYS})`);

/** The button that does `act` in the row of the failed upload of file `name`. */
export const failedAct = (name: string, act: "again" | "leave"): string =>
  `${FAILED_ROWS}.find((row) => row.querySelector(".row-name").textContent === ${JSON.stringify(name)})
    ?.querySelector('[data-act="${act}"]')`;
