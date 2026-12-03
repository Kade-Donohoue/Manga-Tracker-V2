/** How a reader's position was carried over to another chapter list (server: placeReader). */
export type Placement = 'unchanged' | 'slug' | 'number' | 'closest' | 'none' | 'clamped';

const ch = (text: string | null | undefined) => (text ? `ch. ${text}` : 'their chapter');

/**
 * One sentence on where a reader goes and why. `target` names the list they move to,
 * e.g. "the kept copy" or "the new list".
 */
export function explainPlacement(
  method: Placement,
  from: string | null | undefined,
  to: string | null | undefined,
  target: string
): string {
  switch (method) {
    case 'unchanged':
      return 'Stays where they are.';
    case 'slug':
      return `Same chapter link found on ${target}, so they stay on ${ch(to)}.`;
    case 'number':
      return `${target[0].toUpperCase()}${target.slice(1)} has ${ch(to)} too, so they stay on it.`;
    case 'closest':
      return (
        `${target[0].toUpperCase()}${target.slice(1)} has no ${ch(from)}, so they go back to ` +
        `${ch(to)}, the nearest chapter before it. Nothing gets skipped; anything after shows as unread.`
      );
    case 'none':
      return `${target[0].toUpperCase()}${target.slice(1)} has nothing at or before ${ch(from)}, so they start from the beginning.`;
    case 'clamped':
      return Number.isFinite(parseFloat(from ?? ''))
        ? `Their position was past the end of the list, so they go to the last chapter (${ch(to)}).`
        : `Their chapter "${from}" has no number to match, so they keep the same position (${ch(to)}).`;
  }
}
