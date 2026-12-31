// The page's notices: one Notices (sdk/notices.ts) for as long as the page lives, and the page's
// parts that show it, which main binds once: the header's Notices button, its count over the glyph
// while the set holds any, "99+" past that, and its name saying how many; the popover the button
// opens, listing each notice in web-components' row, a link to its href, the rows one stop of Tab
// (row-keys.ts), or saying there are none, following a link closing it; and the page's one polite
// live region, which says each notice newly set once. A notice keeps its row while it stands, so
// the focus stays as others come and go, and goes to the first row left, else to the button, once
// its own is gone.
// See ../../docs/client.md

import { RowKeys } from "./components/row-keys.ts";
import { Notices } from "./sdk/notices.ts";
import type { AnnounceDetail, Notice } from "./sdk/notices.ts";

let shared: Notices | undefined;

/** The page's notices, made on the first call. */
export function notices(): Notices {
  shared ??= new Notices();
  return shared;
}

/** What the Notices button is named while the set holds `count` notices. */
export const noticesLabel = (count: number): string =>
  count === 0 ? "Notices" : `Notices, ${count}`;

const MOST = 99;

/** What the count over the Notices button's glyph shows of `count` notices. */
export const noticesCount = (count: number): string => (count > MOST ? `${MOST}+` : String(count));

const followed = (event: MouseEvent): boolean =>
  event.button === 0 &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  !event.altKey &&
  event.composedPath().some((target) => target instanceof HTMLAnchorElement);

function entryOf({ key }: Notice): HTMLLIElement {
  const entry = document.createElement("li");
  entry.className = "row";
  const link = document.createElement("a");
  link.className = "row-main";
  link.dataset.key = key;
  const words = document.createElement("span");
  words.className = "row-words row-name";
  link.append(words);
  entry.append(link);
  return entry;
}

/** Binds the page's notices to the parts of the page page.ts writes under `root`: the header's
 * .notices-button and its .notices-count, the #notices popover's .notices-list and .notices-empty,
 * and the .notices-live region. */
export function showNotices(root: ParentNode = document): void {
  const button = root.querySelector<HTMLButtonElement>(".notices-button");
  const count = button?.querySelector<HTMLElement>(".notices-count");
  const popover = root.querySelector<HTMLElement>("#notices");
  const list = popover?.querySelector<HTMLElement>(".notices-list");
  const empty = popover?.querySelector<HTMLElement>(".notices-empty");
  const live = root.querySelector<HTMLElement>(".notices-live");
  if (!button || !count || !popover || !list || !empty || !live) {
    throw new Error("the page has no Notices button, popover, and live region for its notices");
  }
  const held = notices();
  const entries = new Map<string, HTMLLIElement>();
  new RowKeys(list);
  const render = () => {
    const shown = held.list();
    const hadFocus = list.contains(document.activeElement);
    for (const [key, entry] of entries) {
      if (held.get(key)) continue;
      entry.remove();
      entries.delete(key);
    }
    for (const notice of shown) {
      const entry = entries.get(notice.key) ?? entryOf(notice);
      const link = entry.querySelector("a")!;
      link.href = notice.href;
      link.firstElementChild!.textContent = notice.text;
      if (!entries.has(notice.key)) list.append(entry);
      entries.set(notice.key, entry);
    }
    if (hadFocus && !list.contains(document.activeElement)) {
      (list.querySelector<HTMLElement>("a") ?? button).focus();
    }
    list.hidden = shown.length === 0;
    empty.hidden = shown.length > 0;
    count.hidden = shown.length === 0;
    count.textContent = noticesCount(shown.length);
    button.setAttribute("aria-label", noticesLabel(shown.length));
  };
  held.addEventListener("change", render);
  held.addEventListener("announce", (event) => {
    live.textContent = (event as CustomEvent<AnnounceDetail>).detail.notice.text;
  });
  popover.addEventListener("click", (event) => {
    if (followed(event)) popover.hidePopover();
  });
  render();
}
