import type { Change, ChangeSide } from '../guidelineTracking/types.js'
import { joinText } from '../guidelineTracking/sentences.js'
import { mostAlike, placesOfWords, type Place, type Stretch, type TextIndex } from './places.js'

/** Follows a passage of the older edition into the newer one. A guideline can say the same twice, so where a change stands decides. */
export interface Follower {
  /** The changes that touch the passage itself. */
  changesOver(place: Place): Change[]
  /** The passage word for word in the newer edition. Null when its own words changed or went. */
  sameWords(place: Place): Place | null
  /** The passage in the newer edition: word for word, or else what became of it. Null when there is nothing like it. */
  follow(place: Place): Place | null
}

const SLACK = 0.001
const meets = (a: Stretch, b: Stretch): boolean => a.from <= b.to && b.from <= a.to
const wordsOf = (index: TextIndex, { from, to }: Stretch): string[] => index.words.slice(from, to + 1).flat()

/** The sentences of each page, by their number. */
function byPage(index: TextIndex): Map<number, number[]> {
  const pages = new Map<number, number[]>()
  index.sentences.forEach(({ words }, at) => {
    for (const page of new Set(words.flatMap((w) => w.rects.map((r) => r.page)))) pages.set(page, [...pages.get(page) ?? [], at])
  })
  return pages
}

/** The sentences that one side of a change stands on. */
function stretchOf(index: TextIndex, pages: ReadonlyMap<number, readonly number[]>, side: ChangeSide | null): Stretch | null {
  if (!side) return null
  const isIn = (at: number) => index.sentences[at].words.some((word) => word.rects.some((r) => side.rects.some((box) => {
    const [x, y] = [r.x + r.w / 2, r.y + r.h / 2]
    return box.page === r.page && x >= box.x - SLACK && x <= box.x + box.w + SLACK && y >= box.y - SLACK && y <= box.y + box.h + SLACK
  })))
  const on = [...new Set(side.rects.map((r) => r.page))].flatMap((page) => pages.get(page) ?? []).filter(isIn)
  return on.length > 0 ? { from: Math.min(...on), to: Math.max(...on) } : null
}

export function createFollower(beforeText: TextIndex, afterText: TextIndex, changes: readonly Change[]): Follower {
  const [oldPages, newPages] = [byPage(beforeText), byPage(afterText)]
  const traced = changes.map((change) => ({ change, old: stretchOf(beforeText, oldPages, change.before), now: stretchOf(afterText, newPages, change.after) }))
  const over = (place: Place) => traced.filter(({ old }) => old !== null && meets(old, place))
  /** Only its place or its printed number changed. */
  const keepsWords = ({ old, now }: (typeof traced)[number]) => old !== null && now !== null && wordsOf(beforeText, old).join(' ') === wordsOf(afterText, now).join(' ')
  const depth = (index: TextIndex, at: number) => at / Math.max(1, index.sentences.length)

  function sameWords(place: Place): Place | null {
    const words = wordsOf(beforeText, place)
    const places = placesOfWords(afterText, words)
    const own = over(place)
    // Its words can still stand somewhere: that is another clause, unless it is one more than there were.
    if (own.some((t) => !keepsWords(t)) && places.length < placesOfWords(beforeText, words).length) return null
    const isTraced = (p: Place) => own.some(({ now }) => now !== null && meets(now, p))
    const far = (p: Place) => Math.abs(depth(beforeText, place.from) - depth(afterText, p.from))
    const [best] = [...places].sort((a, b) => Number(isTraced(b)) - Number(isTraced(a)) || Number(b.clause === place.clause) - Number(a.clause === place.clause) || far(a) - far(b))
    return best ?? null
  }

  return {
    changesOver: (place) => over(place).map(({ change }) => change),
    sameWords,
    follow(place) {
      const same = sameWords(place)
      if (same) return same
      const words = wordsOf(beforeText, place)
      const traces = over(place).flatMap(({ now }) => now ?? [])
      if (traces.length === 0) return mostAlike(afterText, words)
      const [{ from, to }] = traces
      const own = afterText.sentences.slice(from, to + 1)
      return mostAlike(afterText, words, traces)
        ?? { page: own[0].words[0].rects[0].page, text: own.map((s) => joinText(s.words)).join(' '), clause: own[0].clause, how: 'alike', from, to }
    },
  }
}
