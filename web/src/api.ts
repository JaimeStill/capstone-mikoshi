// The app's API client: web-app-sdk's client over the config's apiBase, resolved against the
// document's base, made on its first use, after main has set the config; and the text a refusal's
// problem shows.

import { createClient } from "@standards-lab/web-app-sdk/api.js";
import type { Client, Problem } from "@standards-lab/web-app-sdk/api.js";

import { appConfig } from "./config.ts";

let client: Client | undefined;

/** The API's base, the config's apiBase resolved against the document's base, as an absolute
 * URL. */
export function apiBase(): string {
  return new URL(appConfig().apiBase, document.baseURI).href;
}

/** The client every domain service calls through, made on the first call. */
export function api(): Client {
  client ??= createClient({ base: apiBase() });
  return client;
}

/** The text a problem shows: its title, then its detail when it has one. */
export function problemText(problem: Problem): string {
  return problem.detail ? `${problem.title}: ${problem.detail}` : problem.title;
}
