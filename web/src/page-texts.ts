// The texts typed in the page's chats and new chats and not sent yet (sdk/typed-texts.ts), for as
// long as the page lives. The chat views keep and show them (views/chat.ts), and what deletes a
// chat (chat-actions.ts) or a context (page-contexts.ts) in this page drops those that were there.
// See ../../docs/client.md

import { TypedTexts } from "./sdk/typed-texts.ts";

/** The page's typed texts. */
export const typedTexts = new TypedTexts();
