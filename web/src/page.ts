// The page module, which the shell loads with blocking="render" after the theme module (theme.ts)
// and ahead of the app's entry (main.ts), so the page is drawn before the browser first paints: it
// writes the foundation's application page into the shell's empty <body>, its header with the
// side pane's button, the title, and the Help and Settings buttons; the side pane, web-components'
// sl-drawer labelled Contexts, holding the selected context's path of names, an sl-context-path the
// entry fills, a link to the root context, the actions on the selected context, New context,
// Rename, Move, and Delete, each opening its dialog by the show-modal command, disabled until the
// entry enables them, and the context tree, an sl-context-tree the entry defines and fills;
// <main>, the main pane, where the router mounts each view; the Help and Settings dialogs; and the
// dialog of each action, a form the entry answers. The drawer's module loads
// with the entry, so app.css keeps the drawer out of sight until it is defined. The entry opens the
// drawer on the side pane's button's --show command; the button shows only below the drawer's dock,
// 48rem. The glyphs are web-icons' modules, each its icon's <svg> markup, since the service renders
// the page and no build fills a marker.

import gear from "@standards-lab/web-icons/octicon/gear-16";
import question from "@standards-lab/web-icons/octicon/question-16";
import sidebar from "@standards-lab/web-icons/octicon/sidebar-expand-16";
import x from "@standards-lab/web-icons/octicon/x-16";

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
    <div class="context-actions">
      <button type="button" class="button" data-action="create" commandfor="context-create" command="show-modal" aria-describedby="context-create-note" disabled>New context</button>
      <button type="button" class="button" data-action="rename" commandfor="context-rename" command="show-modal" disabled>Rename</button>
      <button type="button" class="button" data-action="move" commandfor="context-move" command="show-modal" disabled>Move</button>
      <button type="button" class="button" data-action="delete" commandfor="context-delete" command="show-modal" disabled>Delete</button>
    </div>
    <p id="context-create-note" class="context-actions-note text-quiet-s" hidden>A query context is a leaf: no context is created under it.</p>
    <sl-context-tree label="Context tree"></sl-context-tree>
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
  </dialog>
  ${dialog(
    "context-create",
    "New context",
    `<p>Under <strong class="context-subject"><sl-context-path></sl-context-path></strong></p>
      <div class="field">
        <label for="context-create-name">Name</label>
        <input id="context-create-name" name="name" required autocomplete="off" />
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
        <input id="context-rename-name" name="name" required autocomplete="off" />
      </div>`,
    "Rename",
  )}
  ${dialog(
    "context-move",
    "Move context",
    `<p>Move <strong class="context-subject"><sl-context-path></sl-context-path></strong> under the context chosen below.</p>
      <sl-context-tree label="New parent"></sl-context-tree>
      <p>New parent: <strong class="context-target"><sl-context-path fallback="none chosen"></sl-context-path></strong></p>`,
    "Move",
  )}
  ${dialog(
    "context-delete",
    "Delete context",
    `<p>Delete <strong class="context-subject"><sl-context-path></sl-context-path></strong>?</p>
      <p class="context-descendants" hidden></p>`,
    "Delete",
    "button-red",
  )}`;

function dialog(id: string, heading: string, body: string, submit: string, hue = "button-blue") {
  return `<dialog id="${id}" class="dialog-wide context-dialog" aria-labelledby="${id}-title">
    <header class="dialog-header">
      <h2 id="${id}-title">${heading}</h2>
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
    </header>
    <form class="context-form">
      ${body}
      <p class="context-problem" role="alert"></p>
      <p class="context-form-actions"><button type="submit" class="button ${hue}">${submit}</button></p>
    </form>
  </dialog>`;
}
