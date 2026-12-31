// The walk over the places: a person goes from context to file to chat to search, by links, the
// tree, the rows, Back, and a reload, in either layout at any width; creates, renames, moves, and
// deletes what they stand on, pressing once, twice, or Escape; and now and then someone else
// deletes a context. Reads are late or refused.
//
// `address`: once the screen has had time, its view, the marked context, the path, the name, the
// files, and the search field are those of the address, as the service has them now. A list whose
// last read was refused offers to try again, a context whose path was refused shows by its id, and
// one that is gone may stand as it stood, as may a list read before someone deleted a context.
// `asked`: a dialog names the context stood on, as it is or was called, and the requests
// that change something are the ones pressed for. A delete may send none: its reads before it can
// fail, or find it changed.

import { CHATS, CONTEXTS, DEEP_CONTEXTS, ITEMS } from "../browser/support/api.ts";
import type { Context, Placed, Session } from "../browser/support/api.ts";
import { press, reload } from "../browser/support/app.ts";
import { openIn } from "../browser/support/arranged.ts";
import { serveBuild } from "../browser/support/build.ts";
import { FILE_ROWS, LISTED } from "../browser/support/files.ts";
import type { Fault } from "./rules.ts";
import { Broken, OWN, Walk, goTo, hit, rearrange, truth } from "./walk.ts";

const ROOT = CONTEXTS.root.id;
const STEPS = 25;
const ENABLED_MS = 3000;

const VIEWS: [RegExp, string][] = [
  [/^(contexts\/[^/]+)?$/, "app-context"],
  [/^contexts\/[^/]+\/search$/, "app-search"],
  [/^contexts\/[^/]+\/chat$/, "app-chat"],
  [/^contexts\/[^/]+\/chat\/[^/]+$/, "app-session"],
  [/^contexts\/[^/]+\/items\/[^/]+$/, "app-item"],
  [/^chats$/, "app-chats"],
  [/^signals$/, "app-signals"],
  [/^/, "app-not-found"],
];

interface Shown {
  address: string;
  query: string;
  tag?: string;
  context: string | null;
  within: string | null;
  marked: string;
  path: string | null;
  name: string | null;
  field: string;
  files: string[];
  isListed: boolean;
  offersAgain: boolean;
}

const SHOWN = `(() => {
  const view = navigation.transition ? undefined : document.querySelector("main").firstElementChild;
  const { pathname, searchParams } = new URL(location.href);
  return {
    address: pathname.slice(new URL(document.baseURI).pathname.length),
    query: searchParams.get("q") ?? "",
    tag: view?.localName,
    context: view?.getAttribute("context"),
    within: view?.getAttribute("item") ?? view?.getAttribute("session"),
    marked: document.querySelector("#side-tree").selected,
    path: document.querySelector("main .context-path sl-context-path")?.text ?? null,
    name: document.querySelector("main .action-bar-name")?.textContent ?? null,
    field: document.querySelector("header input[type=search]").value,
    files: ${FILE_ROWS}.map((row) => (row.dataset.key ? row : row.querySelector("[data-key]")).dataset.key),
    isListed: ${LISTED},
    offersAgain: view?.innerText.includes("Try again") ?? false,
  };
})()`;

type Action = "create" | "rename" | "move" | "delete";

const REQUESTS: Record<string, [string, string]> = {
  "context-create": ["POST", "contexts"],
  "context-rename": ["PUT", "contexts/:id"],
  "context-move": ["POST", "contexts/:id/move"],
  "context-delete": ["DELETE", "contexts/:id"],
  "chat-rename": ["PUT", "contexts/:id/sessions/:session"],
  "chat-delete": ["DELETE", "contexts/:id/sessions/:session"],
  "item-delete": ["DELETE", "items/:item"],
};

const filled = (path: string, ids: Record<string, string>): string =>
  path.replace(/:(\w+)/g, (_, name: string) => ids[name] ?? "");

const contextOf = (address: string): string | undefined =>
  address === "" ? ROOT : /^contexts\/([^/]+)/.exec(address)?.[1];

/** Walks over the places from `walk`'s seed. */
export async function walkPlaces(walk: Walk): Promise<void> {
  const { person, steps } = walk;
  const made: string[] = [];
  const asked: { request: string; isSure: boolean }[] = [];
  const refused = new Set<string>();
  const readSince = new Set<string>();
  const called = new Map<string, Set<string>>();

  const app = await serveBuild({
    fixture: {
      contexts: Object.values(DEEP_CONTEXTS),
      filing: (method, path, params, request) => {
        if (request.headers[OWN] || path === "events") return undefined;
        const { id = "", session = "" } = params;
        const name = `${method} ${filled(path, { id, session, item: id })}`;
        if (method !== "GET") made.push(name);
        readSince.add(name);
        const trouble = walk.trouble();
        if (trouble.refused) refused.add(name);
        else refused.delete(name);
        return trouble;
      },
    },
  });
  walk.after(() => app.stop());

  const chats: Session[] = Object.values(CHATS).map(({ session }) => session);
  const files = Object.values(ITEMS).filter(({ contexts }) => contexts.length > 0);
  const contexts = [...Object.values(CONTEXTS), ...Object.values(DEEP_CONTEXTS)];

  const somewhere = (): string => {
    const context = person.pick([ROOT, CONTEXTS.psyops.id, person.pick(contexts).id]);
    const file = person.pick(files);
    const chat = person.pick(chats);
    return person.pick([
      context === ROOT ? "" : `contexts/${context}`,
      context === ROOT ? "" : `contexts/${context}`,
      `contexts/${context}/chat`,
      `contexts/${context}/search?q=ghost`,
      `contexts/${file.contexts[0]}/items/${file.item.id}`,
      `contexts/${file.contexts[0]}/items/${file.item.id}`,
      `contexts/${chat.context_id}/chat/${chat.id}`,
      `contexts/${chat.context_id}/chat/${chat.id}`,
      "chats",
      "signals",
      "nowhere",
    ]);
  };

  const [layout, width] = [person.pick(["standard", "places"] as const), person.pick([390, 1280])];
  const start = somewhere();
  steps.push(`${layout} at ${String(width)}px`, start);
  const page = await openIn(walk, walk.browser, app, start, { layout, width });

  const namesOf = async (context: string): Promise<string | undefined> => {
    const path = await truth<Context[]>(app, `contexts/${context}/path`);
    if (!path) return undefined;
    const names =
      path.length === 1
        ? "root"
        : path
            .slice(1)
            .map(({ name }) => name)
            .join("/");
    called.set(context, (called.get(context) ?? new Set()).add(names));
    return names;
  };

  async function misplaced(): Promise<Fault | undefined> {
    const shown: Shown = await page.evaluate(SHOWN);
    const { address, tag } = shown;
    const wrong = (how: string): Fault => ({ rule: "address", how: `${how}, at /${address}` });
    const view = VIEWS.find(([at]) => at.test(address))?.[1];
    const context = contextOf(address);
    const names = context === undefined ? undefined : await namesOf(context);
    const isGone = context !== undefined && !names;
    if (isGone && tag === "app-not-found") return undefined;
    if (tag !== view) return wrong(`${String(tag)} stands for ${String(view)}`);
    const query = view === "app-search" ? shown.query : "";
    if (shown.field !== query) return wrong(`the search field says "${shown.field}"`);
    if (context === undefined || view === "app-not-found") return undefined;
    const within = /\/(?:chat|items)\/([^/]+)$/.exec(address)?.[1] ?? null;
    if (shown.context !== context) return wrong(`the view is of context ${String(shown.context)}`);
    if (shown.within !== within) return wrong(`the view is of ${String(shown.within)}`);
    if (!names) return undefined;
    if (shown.marked !== context) return wrong(`the tree marks ${shown.marked}`);
    const isUnread = refused.has(`GET contexts/${context}/path`) && shown.path === context;
    if (shown.path !== null && shown.path !== names && !isUnread) {
      return wrong(`the path says ${shown.path} for ${names}`);
    }
    const reads = `GET contexts/${context}/items`;
    if (view === "app-context" && readSince.has(reads)) {
      if (refused.has(reads)) {
        return shown.offersAgain ? undefined : wrong("a list that couldn't be read doesn't say so");
      }
      const list = await truth<{ items: { id: string }[] }>(app, `contexts/${context}/items`);
      const ids = list?.items.map(({ id }) => id).join() ?? "";
      if (!shown.isListed || shown.files.join() !== ids) {
        return wrong(`the list shows ${shown.files.join() || "no file"} for ${ids || "none"}`);
      }
    }
    if (view === "app-item" && !refused.has(`GET items/${String(within)}`)) {
      const item = await truth<Placed["item"]>(app, `items/${String(within)}`);
      if (item && shown.name !== item.name)
        return wrong(`the file is called ${String(shown.name)}`);
    }
    return undefined;
  }

  async function unasked(): Promise<Fault | undefined> {
    const wrong = (how: string): Fault => ({ rule: "asked", how });
    const count = (these: string[], one: string) => these.filter((it) => it === one).length;
    const sure = asked.filter(({ isSure }) => isSure).map(({ request }) => request);
    const all = asked.map(({ request }) => request);
    for (const request of new Set([...made, ...all])) {
      const [sent, least, most] = [made, sure, all].map((these) => count(these, request));
      if (sent > most)
        return wrong(`${request} was sent ${String(sent)} times for ${String(most)}`);
      if (sent < least)
        return wrong(`${request} was sent ${String(sent)} times for ${String(least)}`);
    }
    return undefined;
  }

  const look = async () => {
    await walk.settles(misplaced);
    await walk.settles(unasked);
  };

  const row = (selector: string) => `(() => {
    const rows = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .filter((row) => row.checkVisibility({ visibilityProperty: true }));
    return rows[${String(person.below(3))} % rows.length];
  })()`;

  async function presses(action: Action): Promise<boolean> {
    const button = (within: string) =>
      `document.querySelector('${within} [data-action="${action}"]')`;
    if (await hit(page, button("main .action-bar-actions >"))) return true;
    if (!(await hit(page, `document.querySelector("main .action-more")`))) return false;
    return hit(page, button("main .action-menu:popover-open"));
  }

  async function acts(action: Action): Promise<boolean> {
    const standsAt = (): Promise<string> => page.evaluate(`(${SHOWN}).address`);
    const address = await standsAt();
    const context = contextOf(address) ?? "";
    if (!(await presses(action))) return false;
    if ((await standsAt()) !== address) return false;
    const id: string | undefined = await page.evaluate(
      `document.querySelector("dialog:modal")?.id`,
    );
    const [method, path] = REQUESTS[id ?? ""] ?? [];
    if (id === undefined || method === undefined) return false;
    const within = address.split("/")[3] ?? "";
    const dialog = `document.querySelector("dialog#${id}")`;
    if (action === "create" || action === "rename") {
      await page.evaluate(`${dialog}.querySelector("input[name=name]").select()`);
      await page.cdp("Input.insertText", { text: `named-${String(steps.length)}` });
    }
    if (action === "move") {
      await walk.pause(300);
      const rows = `${dialog}.querySelector("sl-context-tree").shadowRoot
        .querySelectorAll("[role=treeitem] > .row")`;
      await hit(page, `${rows}[${String(person.below(5))} % ${rows}.length]`);
    }
    const submit = `${dialog}.querySelector("button[type=submit]")`;
    const how = person.pick(["once", "once", "twice", "by Enter twice", "Escape"]);
    const isEnabled = await enabled(submit);
    steps.push(isEnabled ? `${id} ${how}` : `${id}, never ready`);
    if (!isEnabled || how === "Escape") {
      await press(page, "Escape");
      return true;
    }
    if (id.startsWith("context-")) {
      const names = await namesOf(context);
      const subject: string = await page.evaluate(
        `${dialog}.querySelector(".context-subject sl-context-path").text`,
      );
      if (names && !called.get(context)?.has(subject)) {
        const how = `${id} names ${String(subject)}, at /${address}`;
        throw new Broken({ rule: "asked", how });
      }
    }
    const request = {
      request: `${method} ${filled(path, { id: context, session: within, item: within })}`,
      isSure: action !== "delete",
    };
    if (how === "by Enter twice") {
      await page.evaluate(`${submit}.focus()`);
      await press(page, "Enter");
      await press(page, "Enter");
    } else if (!(await hit(page, submit, how === "twice" ? 2 : 1))) return false;
    asked.push(request);
    if (person.is(0.3)) await press(page, "Escape");
    return true;
  }

  const enabled = (submit: string): Promise<boolean> =>
    page.evaluate(`new Promise((resolve) => {
      const until = performance.now() + ${String(ENABLED_MS)};
      const look = () => {
        if (!${submit}.disabled) resolve(true);
        else if (performance.now() > until) resolve(false);
        else setTimeout(look, 25);
      };
      look();
    })`);

  async function deletesElsewhere(): Promise<boolean> {
    const context = person.pick(contexts.filter(({ id }) => id !== ROOT)).id;
    const remove = (confirm: number) =>
      fetch(`${app.origin}/api/contexts/${context}?confirm=${String(confirm)}`, {
        method: "DELETE",
        headers: { [OWN]: "yes" },
      });
    let answer = await remove(0);
    if (answer.status === 409) {
      answer = await remove(((await answer.json()) as { descendants: number }).descendants);
    }
    if (!answer.ok) return false;
    readSince.clear();
    steps.push(`(someone deletes ${context})`);
    return true;
  }

  const goes = async () => {
    const path = somewhere();
    await goTo(page, path);
    steps.push(path || "the root");
    return true;
  };
  const treeRow = async () => {
    if (await page.evaluate(`!document.querySelector("sl-drawer").matches(":state(docked)")`)) {
      await page.evaluate("document.activeElement?.blur()");
      await press(page, "c");
    }
    const rows = `document.querySelector("#side-tree").shadowRoot
      .querySelectorAll("[role=treeitem] > .row")`;
    const isHit = await hit(page, `${rows}[${String(person.below(9))} % ${rows}.length]`);
    if (!isHit) await press(page, "Escape");
    return isHit;
  };
  const searches = async () => {
    await page.evaluate("document.activeElement?.blur()");
    await press(page, "/");
    await page.evaluate("document.activeElement.select?.()");
    await page.cdp("Input.insertText", { text: person.pick(["ghost", "tape", "umbrella"]) });
    await press(page, "Enter");
    return true;
  };
  const STEP: Record<string, () => Promise<boolean>> = {
    "goes elsewhere": goes,
    "a context in the tree": treeRow,
    "a file": () => hit(page, row("main .file-row > .row-main"), person.pick([1, 1, 2])),
    "a chat": () => hit(page, row("sl-chat-list .row-main")),
    "the other tab": () => hit(page, row("main .context-tabs nav a:not([aria-current])")),
    searches,
    back: () => page.evaluate("navigation.canGoBack && (history.back(), true)"),
    forward: () => page.evaluate("navigation.canGoForward && (history.forward(), true)"),
    rearranges: async () => steps.push(await rearrange(walk, page)) > 0,
    reloads: async () => person.is(0.4) && (await reload(page), true),
    creates: () => acts("create"),
    renames: () => acts("rename"),
    moves: () => acts("move"),
    deletes: () => acts("delete"),
    "someone else": deletesElsewhere,
  };
  const OFTEN = ["goes elsewhere", "a context in the tree", "a file", "back", "renames", "deletes"];

  await look();
  await walk.take(STEPS, STEP, OFTEN, async () => {
    if (person.is(0.45)) await walk.pause(150);
    else await look();
    if (await page.evaluate(`!!document.querySelector("dialog:modal")`))
      await press(page, "Escape");
  });
  await look();
}
