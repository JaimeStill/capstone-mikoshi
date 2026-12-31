// The Tool rules dialog, as the page draws it (page.ts), opened by the side pane's Tool rules
// action on the selected context once its path is read: it names the context by its path and lists
// its rules in sl-tool-rules, read afresh, with the agent's tools, each time it opens. As it opens
// it reads the tools and the context's rules, then the path of each context a keyed rule names,
// once per context, and shows them together, so nothing moves as they arrive; the inherited rules
// group under the ancestors the selected context's path names. The list's place says that the rules
// are being read, and why they couldn't be, with a way to try again. Remove deletes its rule at
// once, then reads the rules again in place, focus going to the Tool select when it leaves the
// dialog; a refused remove shows its problem in the dialog's alert. The add form, reset as the
// dialog opens, takes a tool from the served tools, saying its default, and an effect; a tool with
// a permission key takes a target, picked in a tree browser of the dialog's own and named by its
// path once read, and Add rule stays disabled until it has one. Add rule adds the rule, then reads
// the rules again, the form kept; a refused add shows its problem in the alert, the form kept.
// See ../../docs/client.md

import type { Problem } from "@standards-lab/web-app-sdk/api.js";

import "./components/context-path.ts";
import "./components/context-tree.ts";
import "./components/tool-rules.ts";

import type { ContextPath } from "./components/context-path.ts";
import type { ContextTree, TreeEventDetail } from "./components/context-tree.ts";
import type { ToolRules } from "./components/tool-rules.ts";
import { problemText } from "./api.ts";
import { defaultText, newRule, ruleGroups, targetIds } from "./components/rule-lists.ts";
import type { Effect, NewRule, Tool } from "./components/rule-lists.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { contextProblem } from "./page-contexts.ts";
import { pathNames } from "./domains/contexts.ts";
import type { Context, contexts } from "./domains/contexts.ts";
import type { rules } from "./domains/rules.ts";
import { find } from "./find.ts";
import { ROOT } from "./selection.ts";

/** The page's Tool rules dialog, `dialog#context-rules`, and its action in `side`, the side pane,
 * reading contexts' paths through `paths` and the rules and tools through `service`. */
export class RulesDialog {
  #paths: ReturnType<typeof contexts>;
  #service: ReturnType<typeof rules>;
  #button: HTMLButtonElement;
  #dialog: HTMLDialogElement;
  #form: HTMLFormElement;
  #subject: ContextPath;
  #tool: HTMLSelectElement;
  #default: HTMLElement;
  #tree: ContextTree;
  #targetLine: HTMLElement;
  #target: ContextPath;
  #submit: HTMLButtonElement;
  #list: ToolRules;
  #problem: HTMLElement;
  #path: Context[] | undefined;
  #shown: Context[] | undefined;
  #reading = 0;
  #tools: readonly Tool[] = [];
  #model: ContextTreeModel | undefined;
  #picked: string | undefined;
  #adding = false;

  constructor(
    side: ParentNode,
    paths: ReturnType<typeof contexts>,
    service: ReturnType<typeof rules>,
  ) {
    this.#paths = paths;
    this.#service = service;
    this.#button = find(side, '[data-action="rules"]');
    const dialog = find<HTMLDialogElement>(document, "dialog#context-rules");
    this.#dialog = dialog;
    this.#form = find(dialog, "form");
    this.#subject = find(dialog, ".context-subject sl-context-path");
    this.#list = find(dialog, "sl-tool-rules");
    this.#tool = find(dialog, "select[name=tool]");
    this.#default = find(dialog, ".rules-default");
    this.#tree = find(dialog, "sl-context-tree");
    this.#targetLine = find(dialog, ".rules-target");
    this.#target = find(dialog, ".rules-target sl-context-path");
    this.#submit = find(dialog, "button[type=submit]");
    this.#problem = find(dialog, ".rules-problem");
    this.#form.addEventListener("change", () => this.#chosen());
    this.#form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.#add();
    });
    const tree = this.#tree;
    tree.addEventListener("expand", (event) => void this.#model?.expand(event.detail.id));
    tree.addEventListener("collapse", (event) => this.#model?.collapse(event.detail.id));
    tree.addEventListener("more", (event) => void this.#model?.more(event.detail.id));
    tree.addEventListener("select", (event) => {
      const { id } = (event as CustomEvent<TreeEventDetail>).detail;
      this.#pick(id);
    });
    dialog.addEventListener("command", (event) => {
      if ((event as CommandEvent).command !== "show-modal") return;
      if (!this.#path) {
        event.preventDefault();
        return;
      }
      void this.#open(this.#path);
    });
    this.#list.addEventListener("remove", (event) => void this.#remove(event.detail.rule));
    this.#list.addEventListener("again", () => {
      if (!this.#shown || this.#adding) return;
      this.#list.problem = "";
      this.#tool.focus();
      void this.#read(this.#shown, ++this.#reading);
    });
    dialog.addEventListener("close", () => {
      if (!dialog.open) this.#reading += 1;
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
    this.#form.reset();
    this.#model = undefined;
    this.#picked = undefined;
    this.#tree.nodes = [];
    this.#tree.selected = undefined;
    this.#target.names = undefined;
    this.#chosen();
    this.#list.rules = undefined;
    this.#list.problem = "";
    this.#list.groups = [];
    this.#list.busy = false;
    this.#problem.textContent = "";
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
    if (!removed.ok) await this.#refused(removed.problem);
    else await this.#read(path, reading);
    if (this.#dialog.open && !this.#dialog.matches(":focus-within")) this.#tool.focus();
  }

  async #add(): Promise<void> {
    const path = this.#shown;
    const rule = this.#rule;
    if (!path || !rule || this.#adding) return;
    const reading = ++this.#reading;
    this.#adding = true;
    this.#list.busy = true;
    this.#problem.textContent = "";
    const added = await this.#service.add(path[path.length - 1].id, rule);
    this.#adding = false;
    if (reading !== this.#reading) return;
    if (!added.ok) return this.#refused(added.problem);
    await this.#read(path, reading);
  }

  get #chosenTool(): Tool | undefined {
    return this.#tools.find(({ name }) => name === this.#tool.value);
  }

  get #rule(): NewRule | undefined {
    const effect = this.#form.querySelector<HTMLInputElement>("input[name=effect]:checked");
    return newRule(this.#chosenTool, (effect?.value ?? "allow") as Effect, this.#picked);
  }

  #chosen(): void {
    const tool = this.#chosenTool;
    this.#default.textContent = tool ? defaultText(tool.default) : "";
    const keyed = tool?.key !== undefined;
    this.#tree.hidden = !keyed;
    this.#targetLine.hidden = !keyed;
    if (keyed && !this.#model) {
      this.#model = new ContextTreeModel(this.#paths, (nodes) => {
        this.#tree.nodes = nodes;
      });
      void this.#model.expand(ROOT);
    }
    this.#submit.disabled = this.#rule === undefined;
  }

  #pick(id: string): void {
    this.#picked = id;
    this.#tree.selected = id;
    this.#target.names = undefined;
    this.#chosen();
    void this.#paths.path(id).then((result) => {
      if (this.#picked === id) this.#target.names = result.ok ? pathNames(result.data) : undefined;
    });
  }

  #offer(tools: readonly Tool[]): void {
    this.#tools = tools;
    const names = tools.map(({ name }) => name);
    const offered = [...this.#tool.options].map(({ value }) => value);
    if (names.join("\n") !== offered.join("\n")) {
      const chosen = this.#tool.value;
      this.#tool.replaceChildren(...names.map((name) => new Option(name, name)));
      if (names.includes(chosen)) this.#tool.value = chosen;
    }
    this.#chosen();
  }

  async #read(path: Context[], reading: number): Promise<void> {
    const context = path[path.length - 1];
    const [tools, read] = await Promise.all([
      this.#service.tools(),
      this.#service.read(context.id),
    ]);
    if (reading !== this.#reading) return;
    if (!tools.ok) return this.#unread(tools.problem);
    this.#offer(tools.data.tools);
    if (!read.ok) return this.#unread(read.problem);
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
  }

  async #unread(problem: Problem): Promise<void> {
    if (this.#list.rules !== undefined) return this.#refused(problem);
    const text = await this.#said(problem);
    if (text !== undefined) this.#list.problem = text;
  }

  async #refused(problem: Problem): Promise<void> {
    const text = await this.#said(problem);
    if (text === undefined) return;
    this.#list.busy = false;
    this.#problem.textContent = text;
  }

  async #said(problem: Problem): Promise<string | undefined> {
    const context = this.#shown?.at(-1);
    const reading = this.#reading;
    const text = context ? await contextProblem(context.id, problem) : problemText(problem);
    return reading === this.#reading ? text : undefined;
  }
}
