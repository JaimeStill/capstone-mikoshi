// The Tool rules dialog, as the page draws it (page.ts), opened by the side pane's Tool rules
// action on the selected context once its path is read: it names the context by its path and lists
// its rules in sl-tool-rules, read afresh, with the agent's tools, each time it opens. As it opens
// it reads the tools and the context's rules, then the path of each context a keyed rule names,
// once per context, and shows them together, so nothing moves as they arrive; the inherited rules
// group under the ancestors the selected context's path names. A status line says the rules are
// being read, and a refused read shows its problem. Remove deletes its rule at once, then reads the
// rules again in place; a refused remove shows its problem in the dialog's alert.
// See ../../docs/client.md

import type { Problem } from "@standards-lab/web-app-sdk/api.js";

import "./components/context-path.ts";
import "./components/tool-rules.ts";

import type { ContextPath } from "./components/context-path.ts";
import type { ToolRules } from "./components/tool-rules.ts";
import { problemText } from "./api.ts";
import { ruleGroups, targetIds } from "./components/rule-lists.ts";
import { pathNames } from "./domains/contexts.ts";
import type { Context, contexts } from "./domains/contexts.ts";
import type { rules } from "./domains/rules.ts";

/** What the status line says while the rules are read. */
export const READING = "Reading the rules…";

function find<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`the page has no ${selector}`);
  return element;
}

/** The page's Tool rules dialog, `dialog#context-rules`, and its action in `side`, the side pane,
 * reading contexts' paths through `paths` and the rules and tools through `service`. */
export class RulesDialog {
  #paths: ReturnType<typeof contexts>;
  #service: ReturnType<typeof rules>;
  #button: HTMLButtonElement;
  #subject: ContextPath;
  #list: ToolRules;
  #status: HTMLElement;
  #problem: HTMLElement;
  #path: Context[] | undefined;
  #shown: Context[] | undefined;
  #reading = 0;

  constructor(
    side: ParentNode,
    paths: ReturnType<typeof contexts>,
    service: ReturnType<typeof rules>,
  ) {
    this.#paths = paths;
    this.#service = service;
    this.#button = find(side, '[data-action="rules"]');
    const dialog = find<HTMLDialogElement>(document, "dialog#context-rules");
    this.#subject = find(dialog, ".context-subject sl-context-path");
    this.#list = find(dialog, "sl-tool-rules");
    this.#status = find(dialog, ".rules-status");
    this.#problem = find(dialog, ".rules-problem");
    dialog.addEventListener("command", (event) => {
      if ((event as CommandEvent).command !== "show-modal") return;
      if (!this.#path) {
        event.preventDefault();
        return;
      }
      void this.#open(this.#path);
    });
    this.#list.addEventListener("remove", (event) => void this.#remove(event.detail.rule));
    dialog.addEventListener("close", () => {
      this.#reading += 1;
    });
  }

  /** Acts on the context `path` ends at, the selected context's path from the root; undefined,
   * while it is read or when it can't be, disables the action. */
  select(path: Context[] | undefined): void {
    this.#path = path;
    this.#button.disabled = path === undefined;
  }

  async #open(path: Context[]): Promise<void> {
    const reading = ++this.#reading;
    this.#shown = path;
    this.#subject.names = pathNames(path);
    this.#list.rules = undefined;
    this.#list.groups = [];
    this.#list.busy = false;
    this.#problem.textContent = "";
    this.#status.textContent = READING;
    await this.#read(path, reading);
  }

  async #remove(rule: string): Promise<void> {
    const path = this.#shown;
    if (!path) return;
    const reading = ++this.#reading;
    this.#list.busy = true;
    this.#problem.textContent = "";
    const removed = await this.#service.remove(path[path.length - 1].id, rule);
    if (reading !== this.#reading) return;
    if (!removed.ok) return this.#refused(removed.problem);
    await this.#read(path, reading);
  }

  async #read(path: Context[], reading: number): Promise<void> {
    const context = path[path.length - 1];
    const [tools, read] = await Promise.all([
      this.#service.tools(),
      this.#service.read(context.id),
    ]);
    if (reading !== this.#reading) return;
    if (!tools.ok) return this.#refused(tools.problem);
    if (!read.ok) return this.#refused(read.problem);
    const { rules: own, inherited } = read.data;
    const ids = targetIds([...own, ...inherited], tools.data.tools);
    const named = await Promise.all(
      ids.map(async (id) => {
        const result = await this.#paths.path(id);
        return result.ok ? [[id, pathNames(result.data)] as const] : [];
      }),
    );
    if (reading !== this.#reading) return;
    this.#list.tools = tools.data.tools;
    this.#list.targets = Object.fromEntries(named.flat());
    this.#list.groups = ruleGroups(path, inherited);
    this.#list.rules = own;
    this.#list.busy = false;
    this.#status.textContent = "";
  }

  #refused(problem: Problem): void {
    this.#list.busy = false;
    this.#status.textContent = "";
    this.#problem.textContent = problemText(problem);
  }
}
