// Holds the focus over a change of what stands on the page, by a layout or by the window's width:
// it stays where it was while that still stands, and else goes to the heading of the view, the
// first of its headings that stands, so that a person at the keyboard, or with a screen reader, is
// never left at the page's start. While a dialog is open the focus is the dialog's, and once it
// closes the same holds for what it was opened from. A page with no focus is left without one.
// See ../../docs/client.md

const isStanding = (element: Element): boolean =>
  element.isConnected && element.checkVisibility({ visibilityProperty: true });

const isLost = (): boolean => {
  const { activeElement } = document;
  return activeElement === null || activeElement === document.body || !isStanding(activeElement);
};

const settled = (): Promise<unknown> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** Holds the focus for the views in `outlet`. Returns what to call, before the page is arranged
 * anew, each time what stands on it changes. */
export function holdFocus(outlet: Element): () => void {
  let opener: Element | null = null;
  let hasChanged = false;
  let beforeResize: Element | null = null;

  const restore = async (held: Element | null) => {
    if (held === null || held === document.body) return;
    await settled();
    if (!isLost()) return;
    if (isStanding(held)) (held as HTMLElement).focus({ preventScroll: true });
    if (!isLost()) return;
    const heading = [...outlet.querySelectorAll("h2")].find(isStanding);
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  };

  addEventListener("resize", () => {
    beforeResize = document.activeElement;
    requestAnimationFrame(() => (beforeResize = null));
  });
  document.addEventListener(
    "beforetoggle",
    ({ target, newState }) => {
      if (!(target instanceof HTMLDialogElement) || newState !== "open") return;
      if (document.querySelector("dialog:modal")) return;
      opener = document.activeElement;
      hasChanged = false;
    },
    { capture: true },
  );
  document.addEventListener(
    "close",
    ({ target }) => {
      if (!(target instanceof HTMLDialogElement) || !hasChanged) return;
      if (document.querySelector("dialog:modal")) return;
      hasChanged = false;
      void restore(opener);
    },
    { capture: true },
  );

  return () => {
    if (document.querySelector("dialog:modal")) hasChanged = true;
    void restore(beforeResize ?? document.activeElement);
  };
}
