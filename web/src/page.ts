// The page module, which the shell loads with blocking="render" after the theme module (theme.ts)
// and ahead of the app's entry (main.ts), so the page is drawn before the browser first paints: it
// writes the foundation's application page into the shell's empty <body>, its header with the
// Contexts button, which shows and collapses the side pane and is bound to C, the title, a link to
// the root context, the search field, a form of role search, its field bound to / and showing the
// key inside its box, which the entry answers (header-search.ts), and the Upload, Notices,
// Signals, Help, and Settings buttons, Upload bound to U and opening the Upload dialog, Notices
// bound to N and opening the notices popover, its count over the glyph hidden until the entry
// binds the page's notices (notices.ts), Signals bound to F and opening the signal-flow view,
// which the entry answers; beside them the button that stands for the search field and the menu
// that takes the actions, each where the row has no room for more (header-fit.ts); the strip, a
// nav of two links, the ways to the areas Contexts and Chats, the one the address is in marked,
// which the entry answers (page-areas.ts) and only some layouts show (arrangement.css); the side
// pane, web-components' sl-drawer labelled Contexts and frameless, so docked it draws no frame and
// its heading names it unseen, holding the context tree alone, an sl-context-tree the entry
// defines and fills, which the drawer, as a modal below 48rem, opens on, out of sight, and the
// pane labelled Chats, where the layout has the list of all chats in its place (all-chats.ts);
// <main>, the main pane, where the router mounts each view; the Help dialog, a table of the app's
// keys, which the entry fills (help.ts), over those of its controls, and the Settings dialog; the
// Upload dialog, whose body holds the dropzone, its status line, the target's path, the dropzone's
// note, and the target's tree, a frame of its own, which the entry answers (upload-dialog.ts); and
// the dialog of each action on a context, a form (context-actions.ts), its fields in the body over
// an actions row of its submit button, Move's tree a frame of its own; the item view's Delete
// dialog, a form the item view answers (views/item.ts), the item's name and the count of the
// contexts it is placed in over a red Delete; a chat's Rename and Delete dialogs, forms its view
// answers (chat-actions.ts); Choose a context, a form over a tree, which narrows the list of all
// chats (all-chats.ts); the dialog of what a query context's filter asks (filter-dialog.ts); the
// Tool rules dialog, a form (rules-dialog.ts), the context's path over its rules, sl-tool-rules, a
// frame of its own, the add form's Tool select, which it opens on, the tool's default, the Effect
// radios, the target's tree, a frame of its own shown for a tool with a permission key, and the
// target's path, then a refusal, over an actions row of its Add rule button; the notices popover,
// its heading, its list of notices, and what it says while there are none; and the page's one
// polite live region, which says each new notice. Each dialog is the foundation's dialog column,
// its header and any actions fixed around a body that scrolls. Each opens on its first control
// that edits or chooses, a field, the checked radio, a select, or a tree's current row, or else on
// its heading, never on its Close button. The body takes the side pane's stored collapsed state
// (side-pane.ts) before first paint, and the root the stored layout (layout.ts), whose row
// Settings begins with and opens on. The drawer's module loads with the entry, so app.css keeps
// the drawer out of sight until it is defined. The glyphs are web-icons' modules, each its icon's
// <svg> markup, since the service renders the page and no build fills a marker.

import bell from "@standards-lab/web-icons/octicon/bell-16";
import chats from "@standards-lab/web-icons/octicon/comment-discussion-16";
import folder from "@standards-lab/web-icons/octicon/file-directory-16";
import gear from "@standards-lab/web-icons/octicon/gear-16";
import kebab from "@standards-lab/web-icons/octicon/kebab-horizontal-16";
import pulse from "@standards-lab/web-icons/octicon/pulse-16";
import question from "@standards-lab/web-icons/octicon/question-16";
import search from "@standards-lab/web-icons/octicon/search-16";
import sidebar from "@standards-lab/web-icons/octicon/sidebar-expand-16";
import upload from "@standards-lab/web-icons/octicon/upload-16";
import x from "@standards-lab/web-icons/octicon/x-16";

import { areaOf } from "./areas.ts";
import type { Area } from "./areas.ts";
import { headerFit } from "./header-fit.ts";
import { chatsPlace, holdStoredLayout, layoutRow } from "./layout.ts";
import { BESIDE_CLASS, COLLAPSED_CLASS, NARROW, sideCollapsed } from "./side-pane.ts";

const title = "Mikoshi";
const collapsed = sideCollapsed.get() === "true";
const expanded = !collapsed && !matchMedia(NARROW).matches;
const layout = holdStoredLayout();
const area = areaOf(location.pathname.slice(new URL(document.baseURI).pathname.length));
const isTreeAway = area === "chats" && chatsPlace().inPane;

document.body.className = collapsed ? `page-app ${COLLAPSED_CLASS}` : "page-app";
document.body.innerHTML = `
  <header>
    <button
      type="button"
      class="glyph-button"
      commandfor="contexts"
      command="--toggle"
      aria-label="Contexts"
      aria-description=""
      aria-controls="contexts"
      ${isTreeAway ? "" : `aria-expanded="${expanded}"`}
      data-keys="c"
      interestfor="contexts-hint"
    >
      ${sidebar}
      <span aria-hidden="true"><kbd>C</kbd></span>
    </button>
    <div id="contexts-hint" class="glyph-hint" popover="hint" aria-hidden="true">Contexts</div>
    <h1><a class="header-home" href=".">${title}</a></h1>
    <form class="header-search" role="search">
      <input
        type="search"
        name="q"
        aria-label="Search"
        placeholder="Search"
        autocomplete="off"
        enterkeyhint="search"
        data-keys="/"
      />
      <kbd aria-hidden="true">/</kbd>
      <button
        type="button"
        class="glyph-button header-search-close"
        aria-label="Close the search"
        aria-description=""
        interestfor="search-close-hint"
      >
        ${x}
      </button>
      <div id="search-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close the search</div>
    </form>
    <div class="header-actions">
      <button
        type="button"
        class="glyph-button header-search-open"
        aria-label="Search"
        aria-description=""
        data-keys="/"
        interestfor="search-hint"
      >
        ${search}
      </button>
      <div id="search-hint" class="glyph-hint" popover="hint" aria-hidden="true">Search</div>
      <button
        type="button"
        class="glyph-button"
        commandfor="upload"
        command="show-modal"
        aria-label="Upload"
        aria-description=""
        data-keys="u"
        data-folds="4"
        interestfor="upload-hint"
      >
        ${upload}
        <span aria-hidden="true"><kbd>U</kbd></span>
      </button>
      <div id="upload-hint" class="glyph-hint" popover="hint" aria-hidden="true">Upload</div>
      <button
        type="button"
        class="glyph-button notices-button"
        popovertarget="notices"
        aria-label="Notices"
        aria-description=""
        data-keys="n"
        interestfor="notices-hint"
      >
        ${bell}
        <span class="notices-count" aria-hidden="true" hidden>0</span>
        <span aria-hidden="true"><kbd>N</kbd></span>
      </button>
      <div id="notices-hint" class="glyph-hint" popover="hint" aria-hidden="true">Notices</div>
      <button
        type="button"
        class="glyph-button signals-button"
        aria-label="Signals"
        aria-description=""
        data-keys="f"
        data-folds="1"
        interestfor="signals-hint"
      >
        ${pulse}
        <span aria-hidden="true"><kbd>F</kbd></span>
      </button>
      <div id="signals-hint" class="glyph-hint" popover="hint" aria-hidden="true">Signals</div>
      <button
        type="button"
        class="glyph-button"
        commandfor="help"
        command="show-modal"
        aria-label="Help"
        aria-description=""
        data-keys="?"
        data-folds="2"
        interestfor="help-hint"
      >
        ${question}
        <span aria-hidden="true"><kbd>?</kbd></span>
      </button>
      <div id="help-hint" class="glyph-hint" popover="hint" aria-hidden="true">Help</div>
      <button
        type="button"
        class="glyph-button"
        commandfor="settings"
        command="show-modal"
        aria-label="Settings"
        aria-description=""
        data-keys="s"
        data-folds="3"
        interestfor="settings-hint"
      >
        ${gear}
        <span aria-hidden="true"><kbd>S</kbd></span>
      </button>
      <div id="settings-hint" class="glyph-hint" popover="hint" aria-hidden="true">Settings</div>
      <button
        type="button"
        class="glyph-button header-more"
        popovertarget="header-menu"
        aria-haspopup="menu"
        aria-label="More of the app"
        aria-description=""
        interestfor="header-menu-hint"
        hidden
      >
        ${kebab}
      </button>
      <div id="header-menu-hint" class="glyph-hint" popover="hint" aria-hidden="true">More of the app</div>
      <div id="header-menu" class="action-menu" popover role="menu" aria-label="More of the app"></div>
    </div>
  </header>
  <div id="notices" class="notices-menu" popover aria-labelledby="notices-title">
    <h2 id="notices-title">Notices</h2>
    <ul class="notices-list list-bare" hidden></ul>
    <p class="notices-empty">No notices.</p>
  </div>
  <p class="notices-live visually-hidden" role="status"></p>
  <nav class="strip" aria-label="Areas">
    ${way("contexts", "Contexts", ".", folder)}
    ${way("chats", "Chats", "chats", chats)}
  </nav>
  <sl-drawer id="contexts" label="${isTreeAway ? "Chats" : "Contexts"}" frameless initial-focus="side-tree">
    <div class="side-pane fixed-rows${isTreeAway ? ` ${BESIDE_CLASS}` : ""}">
      <sl-context-tree id="side-tree" class="side-tree scroll-frame" label="Context tree"></sl-context-tree>
    </div>
  </sl-drawer>
  <main></main>
  <dialog id="help" class="dialog-fit" aria-labelledby="help-title">
    ${dialogHeader("help", "Keyboard shortcuts", true)}
    <div class="dialog-body">
      <table class="help-keys">
        <thead>
          <tr>
            <th scope="col">Keys</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody class="help-app"></tbody>
        <tbody>
          <tr>
            <th scope="rowgroup" colspan="2">In a control</th>
          </tr>
          ${controlKeys(["↑", "↓", "Home", "End"], "Go through a tree, a list, or a menu")}
          ${controlKeys(["←", "→"], "Close and open a context in a tree")}
          ${controlKeys(["Enter", "Space"], "Open or choose what has the focus")}
          ${controlKeys(["Enter"], "Send a message")}
          ${controlKeys(["Shift+Enter"], "Begin a new line in a message")}
          ${controlKeys(["Esc"], "Close a dialog, a menu, or the side pane over the page")}
        </tbody>
      </table>
      <p class="help-note text-quiet-s"></p>
    </div>
  </dialog>
  <dialog id="settings" class="dialog-wide" aria-labelledby="settings-title">
    ${dialogHeader("settings", "Settings")}
    <div class="dialog-body">
      ${layoutRow(layout)}
      <sl-settings></sl-settings>
    </div>
  </dialog>
  <dialog id="upload" class="dialog-wide upload-dialog" aria-labelledby="upload-title">
    ${dialogHeader("upload", "Upload")}
    <div class="dialog-body">
      <sl-upload-dropzone disabled></sl-upload-dropzone>
      <p class="upload-status status-line" role="status"></p>
      <p class="upload-target">Into <strong><sl-context-path></sl-context-path></strong></p>
      <p class="upload-note" hidden></p>
      <sl-context-tree class="upload-tree scroll-frame" label="Target context"></sl-context-tree>
    </div>
  </dialog>
  ${dialog(
    "context-create",
    "New context",
    `<p>Under <strong class="context-subject"><sl-context-path></sl-context-path></strong></p>
      <div class="field">
        <label for="context-create-name">Name</label>
        <input id="context-create-name" name="name" required autocomplete="off" autofocus />
      </div>
      <fieldset class="context-kind">
        <legend>Kind</legend>
        <label><input type="radio" name="kind" value="explicit" checked /> Explicit</label>
        <label><input type="radio" name="kind" value="query" /> Query</label>
      </fieldset>
      <sl-filter-editor hidden></sl-filter-editor>`,
    "Create",
  )}
  ${dialog(
    "context-rename",
    "Rename context",
    `<p>Rename <strong class="context-subject"><sl-context-path></sl-context-path></strong></p>
      <div class="field">
        <label for="context-rename-name">Name</label>
        <input id="context-rename-name" name="name" required autocomplete="off" autofocus />
      </div>`,
    "Rename",
  )}
  ${dialog(
    "context-move",
    "Move context",
    `<p>Move <strong class="context-subject"><sl-context-path></sl-context-path></strong> under the context chosen below.</p>
      <sl-context-tree class="move-tree scroll-frame" label="New parent"></sl-context-tree>
      <p>New parent: <strong class="context-target"><sl-context-path fallback="none chosen"></sl-context-path></strong></p>`,
    "Move",
  )}
  ${dialog(
    "context-delete",
    "Delete context",
    `<p>Delete <strong class="context-subject"><sl-context-path></sl-context-path></strong>?</p>
      <div class="context-costs">
        <div class="context-costs-room" aria-hidden="true"></div>
        <div class="context-costs-now" role="status"></div>
      </div>`,
    "Delete",
    "button-red",
    true,
  )}
  ${dialog(
    "item-delete",
    "Delete file",
    `<p>Delete <strong class="item-delete-name"></strong>?</p>
      <p class="item-delete-contexts" hidden></p>`,
    "Delete",
    "button-red",
    true,
  )}
  ${dialog(
    "chat-rename",
    "Rename chat",
    `<div class="field">
        <label for="chat-rename-name">Name</label>
        <input id="chat-rename-name" class="chat-rename-name" name="name" autocomplete="off" autofocus />
      </div>`,
    "Rename",
  )}
  ${dialog(
    "chat-delete",
    "Delete chat",
    `<p>Delete <strong class="chat-delete-name"></strong>?</p>
      <div class="context-costs">
        <div class="context-costs-room" aria-hidden="true"></div>
        <div class="context-costs-now" role="status"></div>
      </div>`,
    "Delete",
    "button-red",
    true,
  )}
  ${dialog(
    "chats-context",
    "Choose a context",
    `<p>The list shows the chats of the context you choose and of those beneath it.</p>
      <sl-context-tree class="move-tree scroll-frame" label="Context"></sl-context-tree>`,
    "Choose",
  )}
  <dialog id="context-filter" class="dialog-fit filter-dialog" aria-labelledby="context-filter-title">
    ${dialogHeader("context-filter", "Filter", true)}
    <div class="dialog-body">
      <p><strong><sl-context-path></sl-context-path></strong> has the files that meet all of these:</p>
      <ul></ul>
      <p>A filter is set when its context is made and can't be changed. For another filter, make a new context.</p>
    </div>
  </dialog>
  <dialog id="context-rules" class="dialog-wide rules-dialog" aria-labelledby="context-rules-title">
    ${dialogHeader("context-rules", "Tool rules")}
    <form>
      <div class="dialog-body">
        <p>Rules on <strong class="context-subject"><sl-context-path></sl-context-path></strong></p>
        <sl-tool-rules class="rules-list scroll-frame"></sl-tool-rules>
        <div class="rules-choice">
          <div class="rules-tool">
            <label for="context-rules-tool">Tool</label>
            <select id="context-rules-tool" name="tool" aria-describedby="context-rules-default" autofocus></select>
          </div>
          <p id="context-rules-default" class="rules-default"></p>
          <fieldset class="rules-effect">
            <legend>Effect</legend>
            <label><input type="radio" name="effect" value="allow" checked /> Allow</label>
            <label><input type="radio" name="effect" value="ask" /> Ask</label>
            <label><input type="radio" name="effect" value="deny" /> Deny</label>
          </fieldset>
        </div>
        <sl-context-tree class="rules-tree scroll-frame" label="Target context" hidden></sl-context-tree>
        <p class="rules-target" hidden>Target: <strong><sl-context-path fallback="none chosen"></sl-context-path></strong></p>
        <p class="rules-problem" role="alert"></p>
      </div>
      <footer class="dialog-actions">
        <button type="submit" class="button button-blue" disabled>Add rule</button>
      </footer>
    </form>
  </dialog>`;

headerFit();

function way(to: Area, name: string, start: string, glyph: string) {
  const current = to === area ? ` aria-current="true"` : "";
  return `<a class="strip-way" data-area="${to}" href="${start}"${current}>${glyph}<span>${name}</span></a>`;
}

function controlKeys(keys: readonly string[], does: string) {
  const caps = keys.map((press) =>
    press
      .split("+")
      .map((key) => `<kbd>${key}</kbd>`)
      .join("+"),
  );
  return `<tr><td>${caps.join(" ")}</td><td>${does}</td></tr>`;
}

function dialogHeader(id: string, heading: string, hasFocus = false) {
  const focus = hasFocus ? ` tabindex="-1" autofocus` : "";
  return `<header class="dialog-header">
      <h2 id="${id}-title"${focus}>${heading}</h2>
      <button
        type="button"
        class="glyph-button"
        commandfor="${id}"
        command="close"
        aria-label="Close"
        aria-description=""
        interestfor="${id}-close-hint"
      >
        ${x}
        <span aria-hidden="true"><kbd>Esc</kbd></span>
      </button>
      <div id="${id}-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close</div>
    </header>`;
}

function dialog(
  id: string,
  heading: string,
  body: string,
  submit: string,
  hue = "button-blue",
  headingFocus = false,
) {
  return `<dialog id="${id}" class="dialog-wide context-dialog" aria-labelledby="${id}-title">
    ${dialogHeader(id, heading, headingFocus)}
    <form>
      <div class="dialog-body">
        ${body}
        <p class="context-problem" role="alert"></p>
      </div>
      <footer class="dialog-actions">
        <button type="submit" class="button ${hue}">${submit}</button>
      </footer>
    </form>
  </dialog>`;
}
