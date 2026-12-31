// A name of its own for a thing of this browser: an upload, or a page that takes a lock.
// See ../../docs/client.md

/** 32 random hexadecimal digits. Unlike crypto.randomUUID, it also works on a page served by plain
 * HTTP from another machine. */
export const token = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
