// The navigations the entry and the views start themselves, each to an href relative to the
// document's base, which the router takes as it takes a link's.

/** Navigates to `href`, relative to the base, as `history` says: an entry of its own by default. */
export const go = (href: string, history: NavigationHistoryBehavior = "auto") =>
  navigation.navigate(new URL(href, document.baseURI).href, { history });

/** Navigates to `href` as `go` does, and resolves to whether the navigation finished: false once
 * another took its place, or it failed. */
export async function arrive(href: string): Promise<boolean> {
  try {
    await go(href).finished;
    return true;
  } catch {
    return false;
  }
}
