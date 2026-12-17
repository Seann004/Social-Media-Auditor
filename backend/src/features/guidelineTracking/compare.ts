import { setImmediate as nextTurn } from 'node:timers/promises'
import { runsOf } from './diffRuns.js'
import { joinKeys, joinText, sentencesOf, type Sentence } from './sentences.js'
import type { Anchor, Change, ChangePart, ChangeSide, ChangeType, Comparison, HighlightRect, PdfText, Word } from './types.js'

/** A stretch where the two documents differ, between two stretches where they agree. */
interface Gap {
  before: readonly Sentence[]
  after: readonly Sentence[]
}

type Draft = Omit<Change, 'id'>

/** Two sentences count as one that was reworded, not as one removed and one added, from this likeness up. */
const SAME_SENTENCE = 0.5
/** Shorter text that turns up elsewhere is a coincidence, not a move. */
const MIN_MOVED_WORDS = 6
/** Past this, aligning by likeness costs too much, and the sentences have little in common anyway. */
const MAX_ALIGN_CELLS = 250_000
/** Longest stretch of work before the server may answer others. */
const TURN_MS = 20

const placeOf = (word: Word): number => word.rects[0].page - 1 + word.rects[0].y

function splitIntoGaps(a: readonly Sentence[], b: readonly Sentence[]): { gaps: Gap[]; anchors: Anchor[] } {
  const gaps: Gap[] = []
  const anchors: Anchor[] = []
  let [i, j] = [0, 0]
  for (const run of runsOf(a.map((s) => s.key), b.map((s) => s.key))) {
    if (run.equal) {
      for (let k = 0; k < run.a; k += 1) anchors.push({ before: placeOf(a[i + k].words[0]), after: placeOf(b[j + k].words[0]) })
    } else {
      gaps.push({ before: a.slice(i, i + run.a), after: b.slice(j, j + run.b) })
    }
    i += run.a
    j += run.b
  }
  return { gaps, anchors }
}

/** How much two sentences share, from 0 to 1: twice the shared words over all words. */
function likeness(a: Map<string, number>, aSize: number, b: readonly Word[]): number {
  const seen = new Map<string, number>()
  let shared = 0
  for (const { key } of b) {
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    if (n <= (a.get(key) ?? 0)) shared += 1
  }
  return (2 * shared) / (aSize + b.length)
}

function wordCounts(words: readonly Word[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { key } of words) counts.set(key, (counts.get(key) ?? 0) + 1)
  return counts
}

/** Pairs each old sentence with the new one it became, keeping their order, so that the total likeness is highest. */
function pairSentences({ before, after }: Gap): [number, number][] {
  const [n, m] = [before.length, after.length]
  if (n === 0 || m === 0 || n * m > MAX_ALIGN_CELLS) return []
  const counts = before.map((s) => wordCounts(s.words))
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const like = Array.from({ length: n }, () => new Float64Array(m))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const l = likeness(counts[i], before[i].words.length, after[j].words)
      like[i][j] = l >= SAME_SENTENCE ? l : 0
      score[i][j] = Math.max(score[i + 1][j], score[i][j + 1], like[i][j] > 0 ? like[i][j] + score[i + 1][j + 1] : 0)
    }
  }
  const pairs: [number, number][] = []
  let [i, j] = [0, 0]
  while (i < n && j < m) {
    if (like[i][j] > 0 && score[i][j] === like[i][j] + score[i + 1][j + 1]) pairs.push([i++, j++])
    else if (score[i + 1][j] >= score[i][j + 1]) i += 1
    else j += 1
  }
  return pairs
}

/** One box per line of text, rather than one per word. */
function boxesOf(words: readonly { word: Word; strong: boolean }[]): HighlightRect[] {
  const boxes: HighlightRect[] = []
  for (const { word, strong } of words) {
    for (const rect of word.rects) {
      const last = boxes.at(-1)
      const follows = last && last.strong === strong && last.page === rect.page && Math.abs(last.y - rect.y) < 0.4 * rect.h && rect.x >= last.x
      if (follows) boxes[boxes.length - 1] = { ...last, w: Math.round((rect.x + rect.w - last.x) * 1e4) / 1e4, h: Math.max(last.h, rect.h) }
      else boxes.push({ ...rect, strong })
    }
  }
  return boxes
}

function sideOf(words: readonly Word[], changed: (index: number) => boolean): ChangeSide {
  const rects = boxesOf(words.map((word, i) => ({ word, strong: changed(i) })))
  return { page: words[0].rects[0].page, text: joinText(words), rects }
}

function wholeSide(words: readonly Word[]): ChangeSide {
  return sideOf(words, () => true)
}

function reworded(before: Sentence, after: Sentence): Draft {
  const parts: ChangePart[] = []
  const [oldWords, newWords] = [new Set<number>(), new Set<number>()]
  let [i, j] = [0, 0]
  for (const run of runsOf(before.words.map((w) => w.key), after.words.map((w) => w.key))) {
    if (run.equal) {
      parts.push({ op: 'same', text: joinText(after.words.slice(j, j + run.b)) })
    } else {
      if (run.a > 0) parts.push({ op: 'removed', text: joinText(before.words.slice(i, i + run.a)) })
      if (run.b > 0) parts.push({ op: 'added', text: joinText(after.words.slice(j, j + run.b)) })
      for (let k = 0; k < run.a; k += 1) oldWords.add(i + k)
      for (let k = 0; k < run.b; k += 1) newWords.add(j + k)
    }
    i += run.a
    j += run.b
  }
  return {
    type: 'modified',
    clause: after.clause ?? before.clause,
    parts,
    before: sideOf(before.words, (k) => oldWords.has(k)),
    after: sideOf(after.words, (k) => newWords.has(k)),
  }
}

function groupsOf(sentences: readonly Sentence[], isNext: (open: readonly Sentence[], sentence: Sentence) => boolean): Sentence[][] {
  const groups: Sentence[][] = []
  for (const sentence of sentences) {
    const open = groups.at(-1)
    if (open && !isNext(open, sentence)) open.push(sentence)
    else groups.push([sentence])
  }
  return groups
}

/** Sentences of one clause that came or went together are one change. A long passage, such as a whole annex, is one per paragraph. */
function byClause(sentences: readonly Sentence[]): Sentence[][] {
  return groupsOf(sentences, (open, s) => open[0].clause !== s.clause)
    .flatMap((group) => (joinText(wordsOf(group)).length <= MAX_PASSAGE_CHARS ? [group] : groupsOf(group, (_open, s) => s.isFirst)))
}

const wordsOf = (group: readonly Sentence[]): Word[] => group.flatMap((s) => s.words)

function oneSided(type: 'added' | 'removed', sentences: readonly Sentence[]): Draft[] {
  return byClause(sentences).map((group) => {
    const side = wholeSide(wordsOf(group))
    const isNew = type === 'added'
    return { type, clause: group[0].clause, parts: [{ op: type, text: side.text }], before: isNew ? null : side, after: isNew ? side : null }
  })
}

/** Sentences of `from` up to the next paired one, as changes, in order with the pairs themselves. */
function changesOfGap(gap: Gap, isMoved: (s: Sentence) => boolean): Draft[] {
  const before = gap.before.filter((s) => !isMoved(s))
  const after = gap.after.filter((s) => !isMoved(s))
  // The same words cut into sentences differently, as when a paragraph is split in two.
  if (joinKeys(wordsOf(before)) === joinKeys(wordsOf(after))) return []
  const drafts: Draft[] = []
  let [i, j] = [0, 0]
  for (const [p, q] of [...pairSentences({ before, after }), [before.length, after.length] as [number, number]]) {
    drafts.push(...oneSided('removed', before.slice(i, p)), ...oneSided('added', after.slice(j, q)))
    if (p < before.length && q < after.length) drafts.push(reworded(before[p], after[q]))
    i = p + 1
    j = q + 1
  }
  return drafts
}

/** Sentences that left one place and turned up unchanged in another, each matched with one twin. */
function findMoves(gaps: readonly Gap[]): Map<Sentence, Sentence> {
  const arrivals = new Map<string, Sentence[]>()
  for (const s of gaps.flatMap((g) => g.after)) arrivals.set(s.key, [...(arrivals.get(s.key) ?? []), s])
  const moves = new Map<Sentence, Sentence>()
  for (const s of gaps.flatMap((g) => g.before)) {
    if (s.words.length < MIN_MOVED_WORDS) continue
    const [twin, ...rest] = arrivals.get(s.key) ?? []
    if (!twin) continue
    moves.set(s, twin)
    arrivals.set(s.key, rest)
  }
  return moves
}

function movedDraft(before: Sentence, after: Sentence): Draft {
  const plain = (words: readonly Word[]) => sideOf(words, () => false)
  return { type: 'moved', clause: after.clause, parts: [{ op: 'same', text: joinText(after.words) }], before: plain(before.words), after: plain(after.words) }
}

/** Above this, a passage that came or went is no longer one thing to read, judge or ask about. */
const MAX_PASSAGE_CHARS = 600

const ANCHORS_PER_PAGE = 4

/** Keeps anchors that move forward in both documents, a few per page. */
function thinned(anchors: readonly Anchor[]): Anchor[] {
  const kept: Anchor[] = []
  for (const a of anchors) {
    const last = kept.at(-1)
    if (last && (a.before - last.before < 1 / ANCHORS_PER_PAGE || a.after <= last.after)) continue
    kept.push(a)
  }
  return kept
}

/** Does slow work item by item, and lets the server answer others in between. */
async function inTurns<T, R>(items: readonly T[], work: (item: T) => readonly R[]): Promise<R[]> {
  const results: R[] = []
  let started = performance.now()
  for (const item of items) {
    results.push(...work(item))
    if (performance.now() - started < TURN_MS) continue
    await nextTurn()
    started = performance.now()
  }
  return results
}

/** What changed from one version of a document to the next. Layout alone (line and page breaks, fonts, margins) is no change. */
export async function compareDocuments(before: PdfText, after: PdfText): Promise<Comparison> {
  const a = sentencesOf(before)
  await nextTurn()
  const b = sentencesOf(after)
  await nextTurn()
  const { gaps, anchors } = splitIntoGaps(a, b)
  await nextTurn()
  const moves = findMoves(gaps)
  const movedTo = new Map([...moves].map(([from, to]) => [to, from]))
  const drafts = await inTurns(gaps, (gap) => [
    ...changesOfGap(gap, (s) => moves.has(s) || movedTo.has(s)),
    ...gap.after.filter((s) => movedTo.has(s)).map((s) => movedDraft(movedTo.get(s)!, s)),
  ])
  const changes = drafts.map((draft, i): Change => ({ id: i + 1, ...draft }))
  const count = (type: ChangeType) => changes.filter((c) => c.type === type).length
  return {
    changes,
    counts: { added: count('added'), removed: count('removed'), modified: count('modified'), moved: count('moved') },
    anchors: thinned(anchors),
  }
}
