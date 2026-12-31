// The look a person chose for sounds, one of sl-artifact-viewer's: how the picture over a sound's
// controls is drawn. It is stored under LOOK_KEPT, per browser, and the browser's other tabs follow
// it, a sound that shows there at once; one a storage refuses holds while the page is open.
// See ../../docs/client.md

import type { LookChangeDetail, SoundLook } from "@standards-lab/web-components/artifact-viewer.js";

import { StoredChoice } from "./sdk/stored-choice.ts";

/** The localStorage key of the look chosen. */
export const LOOK_KEPT = "mikoshi.sound-look";

/** The key that goes to a sound's next look. */
export const LOOK_KEY = "v";

/** What Help calls that key. */
export const LOOK_KEY_LABEL = "Go to a sound's next look";

const LOOKS: Record<SoundLook, true> = {
  wave: true,
  bars: true,
  line: true,
  ring: true,
  spectrogram: true,
};

const stored = new StoredChoice(() => localStorage, {
  key: LOOK_KEPT,
  names: Object.keys(LOOKS) as SoundLook[],
  fallback: "wave",
});

let held = stored.get();
addEventListener("storage", ({ key }) => {
  if (key === LOOK_KEPT || key === null) held = stored.get();
});

/** Shows `viewer`'s sounds in the look chosen, stores the one a person chooses in it, and follows a
 * choice another tab stored, until `signal` aborts. */
export function keepLook(
  viewer: HTMLElementTagNameMap["sl-artifact-viewer"],
  signal: AbortSignal,
): void {
  const show = () => (viewer.look = held);
  show();
  viewer.addEventListener(
    "look-change",
    (event) => {
      held = (event as CustomEvent<LookChangeDetail>).detail.look;
      stored.set(held);
    },
    { signal },
  );
  addEventListener("storage", show, { signal });
}
