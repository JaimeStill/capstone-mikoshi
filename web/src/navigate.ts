// The navigations the entry and the views start themselves, each to an href relative to the
// document's base, which the router takes as it takes a link's.

/** Navigates to `href`, relative to the base, as `history` says: an entry of its own by default. */
export const go = (href: string, history: NavigationHistoryBehavior = "auto") =>
  navigation.navigate(new URL(href, document.baseURI).href, { history });
