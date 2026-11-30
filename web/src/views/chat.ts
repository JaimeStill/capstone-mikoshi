// The chat views: a context's chat sessions and one of its sessions, each a context's path and tab
// row, the chat link current, then the placeholder for what chat-client builds there and, in a
// session's, what lineage adds. Their routes set the context's id as the `context` attribute, and
// a session's route its id as `session`. They render into light DOM, as the context view does.
// Loaded on the first visit to either.

import { placeholder } from "../placeholder.ts";
import type { Placeholder } from "../placeholder.ts";
import { ROOT } from "../selection.ts";
import { contextTabs } from "./context-tabs.ts";

/** The chat sessions view's tag, which the router mounts. */
export const chatTag = "app-chat";

/** One chat session's view's tag, which the router mounts. */
export const sessionTag = "app-session";

const CHAT_CLIENT = {
  task: "chat-client",
  uses: ["sl-chat-thread", "sl-composer", "the citations, a new element in web/src/components"],
};

const LINEAGE = {
  task: "lineage",
  uses: ["the lineage walk, a new element in web/src/components"],
};

function render(view: HTMLElement, title: string, says: Placeholder): void {
  const heading = document.createElement("h2");
  heading.textContent = title;
  view.replaceChildren(
    contextTabs(view.getAttribute("context") ?? ROOT, "chat"),
    heading,
    placeholder(says),
  );
}

class AppChat extends HTMLElement {
  connectedCallback() {
    render(this, "Chat", { view: "the chat sessions view", fills: [CHAT_CLIENT] });
  }
}

class AppSession extends HTMLElement {
  connectedCallback() {
    render(this, "Chat session", { view: "a chat session's view", fills: [CHAT_CLIENT, LINEAGE] });
  }
}

customElements.define(chatTag, AppChat);
customElements.define(sessionTag, AppSession);
