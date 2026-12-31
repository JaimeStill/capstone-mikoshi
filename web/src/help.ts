// The keys that the Help dialog lists, as the page draws it (page.ts): the app's own, which are the
// foundation's bindings but for Help's own dialog, each once, those of the header in the header's
// order, whichever of its buttons have room, and then any other; and, under them, the keys of its
// controls, which the page draws. They are read anew as the dialog opens. A key that the reader's
// settings turn off says so.
// See ../../docs/client.md

import { NOTE, OFF } from "@standards-lab/web-components/shortcuts.js";
import { labels } from "@standards-lab/web-foundation/keys-grammar.js";
import type { Sequence } from "@standards-lab/web-foundation/keys-grammar.js";
import { bindings } from "@standards-lab/web-foundation/keys.js";
import type { Listed } from "@standards-lab/web-foundation/keys.js";

import { find } from "./find.ts";

const cap = (key: string): HTMLElement => {
  const element = document.createElement("kbd");
  element.textContent = key;
  return element;
};

const between = <T>(parts: readonly T[][], joint: T): T[] =>
  parts.flatMap((part, at) => (at === 0 ? part : [joint, ...part]));

const keysOf = (sequence: Sequence): (HTMLElement | string)[] =>
  between(
    labels(sequence).map((press) =>
      between<HTMLElement | string>(
        press.map((key) => [cap(key)]),
        "+",
      ),
    ),
    " then ",
  );

function rowOf({ sequences, label, element, off }: Listed): HTMLElement {
  const row = document.createElement("tr");
  const keys = document.createElement("td");
  keys.append(...between(sequences.map(keysOf), " or "));
  if (off) {
    const word = document.createElement("small");
    word.textContent = OFF;
    row.className = "help-off";
    keys.append(" ", word);
  }
  const does = document.createElement("td");
  does.textContent = label ?? element?.ariaLabel ?? "";
  row.append(keys, does);
  return row;
}

/** Lists the app's keys in the page's Help dialog each time it opens. */
export function answerHelp(): void {
  const dialog = find<HTMLDialogElement>(document, "dialog#help");
  const list = find<HTMLElement>(dialog, ".help-app");
  find(dialog, ".help-note").textContent = NOTE;
  const order = [...document.querySelectorAll<HTMLElement>("body > header [data-keys]")].map(
    ({ dataset }) => dataset.keys,
  );
  const placeOf = ({ keys }: Listed): number => {
    const at = order.indexOf(keys);
    return at === -1 ? order.length : at;
  };
  const draw = () =>
    list.replaceChildren(
      ...bindings(dialog)
        .sort((a, b) => placeOf(a) - placeOf(b))
        .map(rowOf),
    );
  dialog.addEventListener("beforetoggle", ({ newState }) => {
    if (newState === "open") draw();
  });
  addEventListener("storage", draw);
  if (dialog.open) draw();
}
