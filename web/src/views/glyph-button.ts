// A glyph button with its hint, as the views make them: web-foundation's glyph-button sheet draws
// both, and the browser shows and hides the hint.

/** A glyph button named `label` over the icon markup `glyph`, and its hint, with id `hintId` and
 * the text `hintText`, to follow it in the page. */
export function glyphButton(
  label: string,
  glyph: string,
  hintId: string,
  hintText = label,
): [HTMLButtonElement, HTMLElement] {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "glyph-button";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-description", "");
  button.setAttribute("interestfor", hintId);
  button.innerHTML = glyph;
  const hint = document.createElement("div");
  hint.id = hintId;
  hint.className = "glyph-hint";
  hint.setAttribute("popover", "hint");
  hint.setAttribute("aria-hidden", "true");
  hint.textContent = hintText;
  return [button, hint];
}
