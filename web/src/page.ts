// The page module, which the shell loads with blocking="render" after the theme module (theme.ts)
// and ahead of the app's entry (main.ts), so the page is drawn before the browser first paints: it
// writes the foundation's application page into the shell's empty <body>, its header with the
// side pane's button, the title, and the Help and Settings buttons; the side pane, web-components'
// sl-drawer labelled Contexts, holding the selected context's path of names, an sl-context-path the
// entry fills, a link to the root context, and the context tree's placeholder; <main>, the main
// pane, where the router mounts each view; and the Help and Settings dialogs. The drawer's module loads
// with the entry, so app.css keeps the drawer out of sight until it is defined. The entry opens the
// drawer on the side pane's button's --show command; the button shows only below the drawer's dock,
// 48rem. The glyphs are web-icons' modules, each its icon's <svg> markup, since the service renders
// the page and no build fills a marker.

import gear from "@standards-lab/web-icons/octicon/gear-16";
import question from "@standards-lab/web-icons/octicon/question-16";
import sidebar from "@standards-lab/web-icons/octicon/sidebar-expand-16";
import x from "@standards-lab/web-icons/octicon/x-16";

import { placeholder } from "./placeholder.ts";

const title = "Mikoshi";

document.body.className = "page-app";
document.body.innerHTML = `
  <header>
    <button
      type="button"
      class="glyph-button panes-opener"
      commandfor="contexts"
      command="--show"
      aria-label="Contexts"
      aria-description=""
      aria-haspopup="dialog"
      interestfor="contexts-hint"
    >
      ${sidebar}
    </button>
    <div id="contexts-hint" class="glyph-hint" popover="hint" aria-hidden="true">Contexts</div>
    <h1>${title}</h1>
    <div class="header-actions">
      <button
        type="button"
        class="glyph-button"
        commandfor="help"
        command="show-modal"
        aria-label="Help"
        aria-description=""
        data-keys="?"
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
        interestfor="settings-hint"
      >
        ${gear}
        <span aria-hidden="true"><kbd>S</kbd></span>
      </button>
      <div id="settings-hint" class="glyph-hint" popover="hint" aria-hidden="true">Settings</div>
    </div>
  </header>
  <sl-drawer id="contexts" label="Contexts">
    <div class="context-selection">
      <p>Selected: <strong class="context-selected"><sl-context-path></sl-context-path></strong></p>
      <p><a href=".">Root context</a></p>
    </div>
  </sl-drawer>
  <main></main>
  <dialog id="help" class="dialog-fit" aria-labelledby="help-title">
    <header class="dialog-header">
      <h2 id="help-title" tabindex="-1" autofocus>Keyboard shortcuts</h2>
      <button
        type="button"
        class="glyph-button"
        commandfor="help"
        command="close"
        aria-label="Close"
        aria-description=""
        interestfor="help-close-hint"
      >
        ${x}
        <span aria-hidden="true"><kbd>Esc</kbd></span>
      </button>
      <div id="help-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close</div>
    </header>
    <sl-shortcuts></sl-shortcuts>
  </dialog>
  <dialog id="settings" class="dialog-wide" aria-labelledby="settings-title">
    <header class="dialog-header">
      <h2 id="settings-title">Settings</h2>
      <button
        type="button"
        class="glyph-button"
        commandfor="settings"
        command="close"
        aria-label="Close"
        aria-description=""
        interestfor="settings-close-hint"
      >
        ${x}
        <span aria-hidden="true"><kbd>Esc</kbd></span>
      </button>
      <div id="settings-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close</div>
    </header>
    <sl-settings></sl-settings>
  </dialog>`;

document.querySelector("#contexts")?.append(
  placeholder({
    view: "the context tree",
    fills: [
      {
        task: "items-client",
        uses: ["the context-tree browser, a new element in web/src/components"],
      },
    ],
  }),
);
