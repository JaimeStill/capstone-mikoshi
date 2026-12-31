// What the random walks hold the client to, stated once. Each walk looks for faults against some
// of these after its steps; a walk of its own kind says how it finds one.

/** The rules, by the name that a fault gives. */
export const RULES = {
  address: "the screen shows what the address names",
  asked: "each request is one the person pressed for, once, on what was shown",
  files: "no file is lost, or stands twice in a list",
  messages: "no message is lost, or sent twice",
  approvals: "no call is approved unasked",
} as const;

/** A rule broken, and how. */
export interface Fault {
  rule: keyof typeof RULES;
  how: string;
}
