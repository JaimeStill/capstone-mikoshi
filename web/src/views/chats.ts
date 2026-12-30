// The view at the address of the list of all chats: its heading, then the list, whose head is fixed
// over its one region, or, while the page has the list in the side pane, what to do with it there.
// The page has one list (all-chats.ts), which this view takes while it is drawn and which reads
// the address. It renders into light DOM, as the context view does. Loaded on its first visit.
// See ../../../docs/chat.md

import { allChats } from "../all-chats.ts";
import { CHATS_LABEL } from "./context-tabs.ts";

/** The view's tag, which the router mounts. */
export const chatsTag = "app-chats";

/** What the view says while the list stands beside it. */
export const CHOOSE = "Choose a chat from the list, or start a new one.";

class AppChats extends HTMLElement {
  connectedCallback() {
    this.classList.add("fixed-rows");
    const heading = document.createElement("h2");
    heading.className = "chats-title";
    heading.tabIndex = -1;
    heading.autofocus = true;
    heading.textContent = CHATS_LABEL;
    const choose = document.createElement("p");
    choose.className = "chats-choose";
    choose.textContent = CHOOSE;
    this.replaceChildren(heading, choose);
    allChats().enter(this, (isHere) => {
      heading.classList.toggle("visually-hidden", !isHere);
      choose.hidden = isHere;
    });
  }
}

customElements.define(chatsTag, AppChats);
