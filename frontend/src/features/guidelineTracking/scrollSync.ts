import type { Anchor, Side } from './types'

/**
 * Where the text at `place` in one document sits in the other. Between two texts that both documents share it moves
 * evenly, so a paragraph added on one side makes that side scroll past it while the other waits.
 */
export function matchingPlace(anchors: readonly Anchor[], pages: Anchor, from: Side, place: number): number {
  const to: Side = from === 'before' ? 'after' : 'before'
  const points = [{ before: 0, after: 0 }, ...anchors, pages]
  let low = 0
  let high = points.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (points[middle][from] <= place) low = middle
    else high = middle
  }
  const [a, b] = [points[low], points[high]]
  const span = b[from] - a[from]
  const along = span <= 0 ? 0 : Math.min(1, Math.max(0, (place - a[from]) / span))
  return a[to] + along * (b[to] - a[to])
}
