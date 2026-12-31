// What a refusal, or a request that got no answer, says to a person: the text of its problem.

import type { Problem } from "@standards-lab/web-app-sdk/api.js";

/** The text a problem shows: its title, then its detail when it has one. */
export function problemText(problem: Problem): string {
  return problem.detail ? `${problem.title}: ${problem.detail}` : problem.title;
}
