// The chat views: a context's chat sessions and one of its sessions, each a context's path and tab
// row, the chat link current, then the placeholder for what chat-client builds there. Their routes
// set the context's id as the `context` attribute, and a session's route its id as `session`. They
// render into light DOM, as the context view does. Loaded on the first visit to either.

import { placeholder } from "../placeholder.ts";
import { ROOT, contextTabs } from "./context-tabs.ts";

/** The chat sessions view's tag, which the router mounts. */
export const chatTag = "app-chat";

/** One chat session's view's tag, which the router mounts. */
export const sessionTag = "app-session";

const CHAT_CLIENT = {
  task: "chat-client",
  uses: ["sl-chat-thread", "sl-composer", "the citations, a new element in web/src/components"],
};

function render(view: HTMLElement, title: string, what: string): void {
  const heading = document.createElement("h2");
  heading.textContent = title;
  view.replaceChildren(
    contextTabs(view.getAttribute("context") ?? ROOT, "chat"),
    heading,
    placeholder({ view: what, fills: [CHAT_CLIENT] }),
  );
}

class AppChat extends HTMLElement {
  connectedCallback() {
    render(this, "Chat", "the chat sessions view");
  }
}

class AppSession extends HTMLElement {
  connectedCallback() {
    render(this, "Chat session", "a chat session's view");
  }
}

customElements.define(chatTag, AppChat);
customElements.define(sessionTag, AppSession);
