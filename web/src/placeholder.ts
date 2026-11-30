// A placeholder for what a later client task builds: it says which view or pane it stands in for,
// which task fills it, and which elements that task will use. The skeleton's views and the side
// pane each show one; none calls the API.

/** What a placeholder says. */
export interface Placeholder {
  /** The view or pane it stands in for, as "the context view". */
  view: string;
  /** The later client task that fills it, by its name, as "items-client". */
  task: string;
  /** The elements that task will use, each its tag or, for one not yet built, what it is. */
  uses: readonly string[];
}

/** The placeholder's markup: a `.placeholder` block of two paragraphs and the list of elements. */
export function placeholder({ view, task, uses }: Placeholder): HTMLElement {
  const block = document.createElement("div");
  block.className = "placeholder";
  const what = document.createElement("p");
  what.textContent = `This is ${view}, a placeholder.`;
  const who = document.createElement("p");
  const name = document.createElement("strong");
  name.textContent = task;
  who.append("The ", name, " task fills it, with these elements:");
  const list = document.createElement("ul");
  list.append(
    ...uses.map((use) => {
      const item = document.createElement("li");
      if (/^[a-z]+(-[a-z]+)+$/.test(use)) {
        const code = document.createElement("code");
        code.textContent = use;
        item.append(code);
      } else {
        item.textContent = use;
      }
      return item;
    }),
  );
  block.append(what, who, list);
  return block;
}
