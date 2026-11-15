/**
 * Manga name from the tab title, by cutting it at the first match of `suffix`
 * (e.g. / Chapter \d/ in "Name Chapter 19 - Read Online | Site"). Null when nothing is left.
 */
export function titleBefore(suffix: RegExp): string | null {
  const raw = document.title ?? '';
  const match = suffix.exec(raw);
  const name = (match ? raw.slice(0, match.index) : '').trim();
  return name || null;
}
