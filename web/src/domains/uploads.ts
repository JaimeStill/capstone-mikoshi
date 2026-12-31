// The upload resources the app left unfinished on the server, by the location the queue keeps of
// each, for what web-app-sdk's uploader does only with the file at hand: how much of the file the
// server has, and the delete of the resource. An item is never reached through one: once an upload
// is complete the server has no resource at its location, and both calls find nothing.
// See ../../../docs/items.md

import { INTEROP_VERSION } from "@standards-lab/web-app-sdk/upload.js";

/** Unfinished uploads on the server: `sent`, the bytes the server has of the upload at `location`,
 * 0 when it has no such upload, and undefined when it doesn't say, or not within SENT_LASTS; and
 * `remove`, the delete of that upload, resolving whether or not it succeeds, since the server drops
 * by itself what it keeps past its lifetime. */
export interface UnfinishedUploads {
  sent(location: string): Promise<number | undefined>;
  remove(location: string): Promise<void>;
}

/** How long an answer to `sent` is waited for, in milliseconds. */
export const SENT_LASTS = 1000;

const GONE = [404, 410];

const headers = { "Upload-Draft-Interop-Version": String(INTEROP_VERSION) };

/** The unfinished uploads, over fetch. */
export const unfinishedUploads: UnfinishedUploads = {
  async sent(location) {
    try {
      const signal = AbortSignal.timeout(SENT_LASTS);
      const response = await fetch(location, { method: "HEAD", headers, signal });
      if (GONE.includes(response.status)) return 0;
      const offset = response.headers.get("Upload-Offset") ?? "";
      return response.ok && /^\d+$/.test(offset) ? Number(offset) : undefined;
    } catch {
      return undefined;
    }
  },
  async remove(location) {
    await fetch(location, { method: "DELETE", headers }).catch(() => undefined);
  },
};
