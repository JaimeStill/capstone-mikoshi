// The page's uploads (uploads.ts), one for as long as the page lives: over the API, the queue in
// sessionStorage, and the config's chunk size.
// See ../../docs/items.md

import { createUploader } from "@standards-lab/web-app-sdk/upload.js";

import { api, apiBase } from "./api.ts";
import { appConfig } from "./config.ts";
import { items } from "./domains/items.ts";
import { unfinishedUploads } from "./domains/uploads.ts";
import { UploadQueue } from "./sdk/upload-queue.ts";
import { Uploads } from "./uploads.ts";

let shared: Uploads | undefined;

/** The page's Uploads, made on the first call: its uploader under the API's base, repeating a
 * failed request up to 5 times a second apart, its appends no larger than the config's
 * uploadChunkSize, its queue over sessionStorage, and the API's items and unfinished uploads. */
export function uploads(): Uploads {
  shared ??= new Uploads(
    createUploader({
      base: apiBase(),
      attempts: 5,
      delay: 1000,
      chunkSize: appConfig().uploadChunkSize,
    }),
    new UploadQueue(() => sessionStorage),
    items(api()),
    unfinishedUploads,
  );
  return shared;
}
