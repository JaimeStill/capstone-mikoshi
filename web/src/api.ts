// The app's API client: web-app-sdk's client over the config's apiBase, resolved against the
// document's base, made on its first use, after main has set the config; and what a problem says
// (problem-text.ts).

import { createClient } from "@standards-lab/web-app-sdk/api.js";
import type { Client } from "@standards-lab/web-app-sdk/api.js";

import { appConfig } from "./config.ts";

export { problemText } from "./problem-text.ts";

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
