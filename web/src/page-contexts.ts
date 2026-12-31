// The contexts service every part of the page calls, which tells the paths the page knows
// (context-paths.ts) what each call answers, that nothing is at an id for one, and drops the texts
// typed in and beneath a context it deletes (page-texts.ts); and what a dialog says of a problem
// with its context.
// See ../../docs/client.md

import type { Problem } from "@standards-lab/web-app-sdk/api.js";

import { api, problemText } from "./api.ts";
import { ContextPaths } from "./context-paths.ts";
import { contexts } from "./domains/contexts.ts";
import { typedTexts } from "./page-texts.ts";

/** The paths the page knows. */
export const contextPaths = new ContextPaths();

const NOT_FOUND = 404;

const MISSING = [NOT_FOUND, 400];

/** The contexts service, whose answers contextPaths learns from. */
export function contextsService(): ReturnType<typeof contexts> {
  const service = contexts(api());
  const paths = contextPaths;
  return {
    async path(id, signal) {
      const { changes } = paths;
      const result = await service.path(id, signal);
      if (result.ok) paths.read(result.data, changes);
      else if (MISSING.includes(result.problem.status)) paths.gone(id);
      return result;
    },
    async children(id, cursor, signal) {
      const { changes } = paths;
      const result = await service.children(id, cursor, signal);
      if (result.ok) paths.below(id, result.data.items, changes);
      return result;
    },
    async create(context, signal) {
      const result = await service.create(context, signal);
      if (result.ok) paths.changed(result.data);
      return result;
    },
    async rename(id, name, signal) {
      const result = await service.rename(id, name, signal);
      if (result.ok) paths.changed(result.data);
      return result;
    },
    async move(id, parent, signal) {
      const result = await service.move(id, parent, signal);
      if (result.ok) paths.changed(result.data);
      return result;
    },
    async remove(id, confirm, signal) {
      const result = await service.remove(id, confirm, signal);
      if (!result.ok) return result;
      typedTexts.drop(({ context }) => paths.isWithin(context, id));
      paths.gone(id);
      return result;
    },
  };
}

/** What says that nothing is where an address leads, in a few words. */
export const NOTHING = "Nothing is at this place.";

/** What says so in full. */
export const NOWHERE = `${NOTHING} It may have been deleted.`;

/** What a view says once its context is gone. */
export const DELETED = "This context is gone: it was deleted.";

/** What stands in the place of what context `id`, which is gone, held. */
export const goneText = (id: string): string => (contextPaths.wasMet(id) ? DELETED : NOWHERE);

/** What a dialog says once the context it is about is gone. */
export const GONE = "This context is gone: it was deleted since this opened.";

/** The text of `problem`, which refused something asked of context `id`: GONE when the context is
 * no longer there. */
export async function contextProblem(id: string, problem: Problem): Promise<string> {
  if (problem.status !== NOT_FOUND) return problemText(problem);
  const path = await contextsService().path(id);
  return !path.ok && path.problem.status === NOT_FOUND ? GONE : problemText(problem);
}
