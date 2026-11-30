// A placeholder for what later client tasks build: it says which view or pane it stands in for,
// which task fills it and which elements that task will use, then each task that adds to it after
// and the elements each will use. The skeleton's views and the side pane each show one; none calls
// the API.

/** A later client task and what it builds with. */
export interface Fill {
  /** The task, by its name, as "items-client". */
  task: string;
  /** The elements the task will use, each its tag or, for one not yet built, what it is. */
  uses: readonly string[];
}

/** What a placeholder says. */
export interface Placeholder {
  /** The view or pane it stands in for, as "the context view". */
  view: string;
  /** The task that fills it, then any that add to it, in that order. */
  fills: readonly [Fill, ...Fill[]];
}

function elementList(uses: readonly string[]): HTMLUListElement {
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
  return list;
}

/** The placeholder's markup: a `.placeholder` block, a paragraph naming the view, then for each
 * task a paragraph naming it and the list of its elements. */
export function placeholder({ view, fills }: Placeholder): HTMLElement {
  const block = document.createElement("div");
  block.className = "placeholder";
  const what = document.createElement("p");
  what.textContent = `This is ${view}, a placeholder.`;
  block.append(what);
  fills.forEach(({ task, uses }, index) => {
    const who = document.createElement("p");
    const name = document.createElement("strong");
    name.textContent = task;
    who.append(
      "The ",
      name,
      ` task ${index === 0 ? "fills it" : "adds to it"}, with these elements:`,
    );
    block.append(who, elementList(uses));
  });
  return block;
}
