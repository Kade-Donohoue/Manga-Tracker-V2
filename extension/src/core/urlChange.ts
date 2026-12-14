/**
 * Calls `listener` whenever the page's URL changes in place: the site's own history.pushState /
 * replaceState (client-side chapter changes, readers keeping their position in the hash).
 *
 * Content scripts run in an isolated world and can't wrap the page's history methods, but the
 * Navigation API's currententrychange event reaches every world. Browsers without the API get
 * nothing here; callers keep a timer as the backup. Returns a function that stops listening.
 */
export function onUrlChange(listener: () => void): () => void {
  const navigation = (globalThis as { navigation?: EventTarget }).navigation;
  if (!navigation?.addEventListener) return () => {};
  navigation.addEventListener('currententrychange', listener);
  return () => navigation.removeEventListener('currententrychange', listener);
}
