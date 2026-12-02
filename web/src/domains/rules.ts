// The tool rules' service over the API's /tools and /contexts/{id}/rules routes, as web-app-sdk's
// domain-service pattern writes one: each route a method returning the call's Result, holding no
// state.
// See ../../../docs/chat.md

import type { Client } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";

import type { Rule, Tool } from "../components/rule-lists.ts";

export type { Rule, Tool } from "../components/rule-lists.ts";

/** The rules read: the context's own rules, in the order they were added, and its ancestors',
 * nearest first. */
export interface Rules {
  rules: Rule[];
  inherited: Rule[];
}

/** The tools read: the agent's tools, in the order the agent is given them. */
export interface Tools {
  tools: Tool[];
}

/** The rules service over `client`: `tools`, the tools a rule may name, each with its default and
 * its permission key; and `read`, a context's rules and those it inherits. */
export const rules = (client: Client) =>
  ({
    tools: (signal?: AbortSignal) => client.get<Tools>("tools", { signal }),
    read: (context: string, signal?: AbortSignal) =>
      client.get<Rules>(`contexts/${encodeURIComponent(context)}/rules`, { signal }),
  }) satisfies Service;
