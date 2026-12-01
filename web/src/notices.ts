// The page's notices: one Notices (sdk/notices.ts) for as long as the page lives, and the page's
// parts that show it, which main binds once: the header's Notices button, its count over the glyph
// while the set holds any and its name saying how many; the popover the button opens, listing each
// notice as a link to its href, or saying there are none, following a link closing it; and the
// page's one polite live region, which says each notice newly set once.
// See ../../docs/client.md

import { Notices } from "./sdk/notices.ts";
import type { AnnounceDetail } from "./sdk/notices.ts";

let shared: Notices | undefined;

/** The page's notices, made on the first call. */
export function notices(): Notices {
  shared ??= new Notices();
  return shared;
}

/** What the Notices button is named while the set holds `count` notices. */
export const noticesLabel = (count: number): string =>
  count === 0 ? "Notices" : `Notices, ${count}`;

const followed = (event: MouseEvent): boolean =>
  event.button === 0 &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  !event.altKey &&
  event.composedPath().some((target) => target instanceof HTMLAnchorElement);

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
  const render = () => {
    const shown = held.list();
    list.replaceChildren(
      ...shown.map(({ key, text, href }) => {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = text;
        const entry = document.createElement("li");
        entry.dataset.key = key;
        entry.append(link);
        return entry;
      }),
    );
    list.hidden = shown.length === 0;
    empty.hidden = shown.length > 0;
    count.hidden = shown.length === 0;
    count.textContent = String(shown.length);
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
