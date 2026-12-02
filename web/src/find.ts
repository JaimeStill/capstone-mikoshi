// The lookup the app's dialogs make of the elements the page draws (page.ts).

/** The first element under `root` that `selector` matches, or an error naming the selector when
 * the page draws none. */
export function find<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`the page has no ${selector}`);
  return element;
}
