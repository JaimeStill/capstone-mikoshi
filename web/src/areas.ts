// The app's two areas, its contexts with what is in them and its chats, and where the person last
// was in each, so that the way to an area leads back there. A place is an address relative to the
// document's base, its query with it, "" the base itself. Signals and an address no route takes are
// in neither area. A place under a context, a chat, or an item that was deleted in this page is
// never led to again, whether the person was there before or comes back to it. It is kept for the
// page's life alone, so after a reload each area starts anew.
// See ../../docs/client.md

import { ROOT } from "./selection.ts";

/** An area's name. */
export type Area = "contexts" | "chats";

interface Place {
  area: Area;
  context?: string;
  thing?: string;
}

function read(place: string): Place | undefined {
  const [path, query] = place.split("?");
  if (path === "") return { area: "contexts" };
  if (path === "chats") {
    return { area: "chats", context: new URLSearchParams(query).get("context") ?? undefined };
  }
  const [under, context, view, thing, ...rest] = path.split("/");
  if (under !== "contexts" || !context || thing === "" || rest.length > 0) return undefined;
  if (view === "chat") return { area: "chats", context, thing };
  if (view === "items" && thing) return { area: "contexts", context, thing };
  if ((view === undefined || view === "search") && !thing) return { area: "contexts", context };
  return undefined;
}

/** The area `place` is in, or undefined for one in neither. */
export const areaOf = (place: string): Area | undefined => read(place)?.area;

/** What the areas are told of the app: `start`, the href where `area` starts while context
 * `selected` is selected, and `isWithin`, whether context `id` is context `above` or beneath it. */
export interface AreaHost {
  start(area: Area, selected: string): string;
  isWithin(id: string, above: string): boolean;
}

/** The areas, and a `change` event each time what `here` or `way` say may differ. */
export class Areas extends EventTarget {
  readonly #host: AreaHost;
  readonly #last = new Map<Area, string>();
  readonly #gone = new Set<string>();
  #here: Area | undefined;
  #selected = ROOT;

  constructor(host: AreaHost) {
    super();
    this.#host = host;
  }

  /** The area the person is in, or undefined. */
  get here(): Area | undefined {
    return this.#here;
  }

  /** The person is at `place`, and context `selected` is selected. */
  at(place: string, selected: string): void {
    this.#here = areaOf(place);
    this.#selected = selected;
    if (this.#here) this.#last.set(this.#here, place);
    this.dispatchEvent(new Event("change"));
  }

  /** The context, the chat, or the item `id` was deleted. */
  gone(id: string): void {
    this.#gone.add(id);
    this.dispatchEvent(new Event("change"));
  }

  /** The href, relative to the base, that the way to `area` leads to: where the person last was in
   * it, or its start, which it is as well from inside the area. */
  way(area: Area): string {
    const last = this.#last.get(area);
    if (area !== this.#here && last !== undefined && !this.#isGone(read(last))) return last || ".";
    return this.#host.start(
      area,
      this.#isGone({ context: this.#selected }) ? ROOT : this.#selected,
    );
  }

  #isGone(place: Partial<Place> | undefined): boolean {
    const { context, thing } = place ?? {};
    return [...this.#gone].some(
      (id) => id === thing || (context !== undefined && this.#host.isWithin(context, id)),
    );
  }
}
