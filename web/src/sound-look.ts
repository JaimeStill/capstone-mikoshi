// The look a person chose for sounds, one of sl-artifact-viewer's: how the picture over a sound's
// controls is drawn. It is a held choice (held-choice.ts), stored under LOOK_KEPT.
// See ../../docs/client.md

import type { LookChangeDetail, SoundLook } from "@standards-lab/web-components/artifact-viewer.js";

import { HeldChoice } from "./held-choice.ts";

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

const choice = new HeldChoice({
  key: LOOK_KEPT,
  names: Object.keys(LOOKS) as SoundLook[],
  fallback: "wave",
});

/** Shows `viewer`'s sounds in the look chosen, stores the one a person chooses in it, and follows a
 * choice another tab stored, until `signal` aborts. */
export function keepLook(
  viewer: HTMLElementTagNameMap["sl-artifact-viewer"],
  signal: AbortSignal,
): void {
  const show = () => (viewer.look = choice.held);
  show();
  viewer.addEventListener(
    "look-change",
    (event) => choice.choose((event as CustomEvent<LookChangeDetail>).detail.look),
    { signal },
  );
  choice.follow(show, signal);
}
