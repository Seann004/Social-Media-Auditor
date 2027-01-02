import { setImmediate as nextTurn } from 'node:timers/promises'
import { alignRows, textBoxesOf, type Edge, type RowCut } from './alignRows.js'
import { runsOf } from './diffRuns.js'
import { createPassageIndex, findPassage } from './passages.js'
import { rounded } from './pdfText.js'
import { FOOTNOTE_CLAUSE, joinKeys, joinText, sentencesOf, type Sentence } from './sentences.js'
import type { Anchor, Caret, Change, ChangePart, ChangeSide, ChangeType, Comparison, HighlightRect, PdfText, Side, Word } from './types.js'

/** The sentence on each side of a stretch, in each document: null at a document's start or end. */
type Around = Record<Side, Sentence | null>

/** A stretch where the two documents differ, between two stretches where they agree. */
interface Gap {
  before: readonly Sentence[]
  after: readonly Sentence[]
  lead: Around
  trail: Around
}

/** A sentence both documents share, the word just before it in each, and whether text that differs comes just before it. */
interface SameStep {
  same: [Sentence, Sentence]
  wordsBefore: [Word | null, Word | null]
  afterGap: boolean
}

/** The documents in reading order: each sentence both share, paired, and the gaps between them. */
type Step = SameStep | { gap: Gap }

type Draft = Omit<Change, 'id'>

/** Where a change starts and ends in each document, to cut the rows that show it side by side. */
interface Edges {
  start: Record<Side, Edge | null>
  end: Record<Side, Edge | null>
}

/** A change, with where to cut for it (null when it gets no row of its own), or a paragraph both documents start. */
type Piece = { draft: Draft; edges: Edges | null } | { cut: RowCut }

/** Two sentences count as one that was reworded, not as one removed and one added, from this likeness up. */
const SAME_SENTENCE = 0.5
/** Past this, aligning by likeness costs too much, and the sentences have little in common anyway. */
const MAX_ALIGN_CELLS = 250_000
/** Longest stretch of work before the server may answer others. */
const TURN_MS = 20

/** Boxes this close in height are on the same line. */
const SAME_LINE = 0.4
/** Room between a gap mark and the word it stands beside, as a share of the page's width. */
const CARET_GAP = 0.002

const placeOf = (word: Word): number => word.rects[0].page - 1 + word.rects[0].y
const isNote = (s: Sentence): boolean => s.clause === FOOTNOTE_CLAUSE
const above = (word: Word): Edge => ({ rect: word.rects[0], below: false })
const below = (word: Word): Edge => ({ rect: word.rects.at(-1)!, below: true })

function splitIntoSteps(a: readonly Sentence[], b: readonly Sentence[]): { steps: Step[]; anchors: Anchor[] } {
  const steps: Step[] = []
  const anchors: Anchor[] = []
  let [i, j] = [0, 0]
  for (const run of runsOf(a.map((s) => s.key), b.map((s) => s.key))) {
    if (run.equal) {
      for (let k = 0; k < run.a; k += 1) {
        const last = steps.at(-1)
        anchors.push({ before: placeOf(a[i + k].words[0]), after: placeOf(b[j + k].words[0]) })
        steps.push({
          same: [a[i + k], b[j + k]],
          wordsBefore: [a[i + k - 1]?.words.at(-1) ?? null, b[j + k - 1]?.words.at(-1) ?? null],
          afterGap: k === 0 && last !== undefined && 'gap' in last,
        })
      }
    } else {
      const lead = { before: a[i - 1] ?? null, after: b[j - 1] ?? null }
      const trail = { before: a[i + run.a] ?? null, after: b[j + run.b] ?? null }
      steps.push({ gap: { before: a.slice(i, i + run.a), after: b.slice(j, j + run.b), lead, trail } })
    }
    i += run.a
    j += run.b
  }
  return { steps, anchors }
}

/** Whether a word is the first of a page that the word before it is not on. */
const startsPage = (word: Word, before: Word | null): boolean => before !== null && word.rects[0].page > before.rects.at(-1)!.page

/**
 * Where the rows that show shared text side by side meet again, so that the text after starts level in both documents:
 * a paragraph both start, the first sentence after text that differs, and each page break in either document. At a page
 * break the other document is cut just above the line that holds the same word.
 */
function samePiece({ same: [a, b], wordsBefore, afterGap }: SameStep): Piece[] {
  if (isNote(a) || isNote(b)) return []
  const pieces: Piece[] = []
  for (let k = 0; k < Math.min(a.words.length, b.words.length); k += 1) {
    const opens = k === 0 && ((a.isFirst && b.isFirst) || afterGap)
    const breaks = startsPage(a.words[k], k === 0 ? wordsBefore[0] : a.words[k - 1]) || startsPage(b.words[k], k === 0 ? wordsBefore[1] : b.words[k - 1])
    if (opens || breaks) pieces.push({ cut: { before: above(a.words[k]), after: above(b.words[k]), opens: null } })
  }
  return pieces
}

/** The spot just before `words[at]`, or just after the last word when `at` is past it: halfway between two words of a line. */
function caretAt(side: Side, words: readonly Word[], at: number): Caret | null {
  const prev = words[at - 1]?.rects.at(-1)
  const next = words[at]?.rects[0]
  if (prev && next && prev.page === next.page && Math.abs(prev.y - next.y) < SAME_LINE * next.h) {
    return { side, page: next.page, x: rounded((prev.x + prev.w + next.x) / 2), y: next.y, h: next.h }
  }
  if (prev) return { side, page: prev.page, x: rounded(prev.x + prev.w + CARET_GAP), y: prev.y, h: prev.h }
  if (next) return { side, page: next.page, x: rounded(next.x - CARET_GAP), y: next.y, h: next.h }
  return null
}

const bySide = (own: Side, mine: Edge | null, other: Edge | null): Record<Side, Edge | null> =>
  own === 'before' ? { before: mine, after: other } : { before: other, after: mine }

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
function pairSentences({ before, after }: Pick<Gap, 'before' | 'after'>): [number, number][] {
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
function boxesOf(words: readonly { word: Word; strong: boolean; part?: number }[]): HighlightRect[] {
  const boxes: HighlightRect[] = []
  for (const { word, strong, part } of words) {
    for (const rect of word.rects) {
      const last = boxes.at(-1)
      const follows = last && last.strong === strong && last.part === part && last.page === rect.page && Math.abs(last.y - rect.y) < SAME_LINE * rect.h && rect.x >= last.x
      if (follows) boxes[boxes.length - 1] = { ...last, w: rounded(rect.x + rect.w - last.x), h: Math.max(last.h, rect.h) }
      else boxes.push({ ...rect, strong, ...(part === undefined ? {} : { part }) })
    }
  }
  return boxes
}

const sideWith = (words: readonly Word[], rects: HighlightRect[]): ChangeSide => ({ page: words[0].rects[0].page, text: joinText(words), rects })

/** A sentence that was reworded. `partOf` numbers its changed words by the bit they belong to. */
const sideOf = (words: readonly Word[], partOf: ReadonlyMap<number, number>): ChangeSide =>
  sideWith(words, boxesOf(words.map((word, i) => ({ word, strong: partOf.has(i), part: partOf.get(i) }))))

const wholeSide = (words: readonly Word[]): ChangeSide => sideWith(words, boxesOf(words.map((word) => ({ word, strong: true }))))

function reworded(before: Sentence, after: Sentence): Draft {
  const parts: ChangePart[] = []
  const carets: Caret[] = []
  const [oldWords, newWords] = [new Map<number, number>(), new Map<number, number>()]
  let part = 0
  let [i, j] = [0, 0]
  for (const run of runsOf(before.words.map((w) => w.key), after.words.map((w) => w.key))) {
    if (run.equal) {
      parts.push({ op: 'same', text: joinText(after.words.slice(j, j + run.b)) })
    } else {
      if (run.a > 0) parts.push({ op: 'removed', text: joinText(before.words.slice(i, i + run.a)) })
      if (run.b > 0) parts.push({ op: 'added', text: joinText(after.words.slice(j, j + run.b)) })
      // Words that came or went with nothing in their place have no box in the other document: a mark shows where.
      const spot = run.a === 0 ? caretAt('before', before.words, i) : run.b === 0 ? caretAt('after', after.words, j) : null
      if (spot) carets.push({ ...spot, part })
      for (let k = 0; k < run.a; k += 1) oldWords.set(i + k, part)
      for (let k = 0; k < run.b; k += 1) newWords.set(j + k, part)
      part += 1
    }
    i += run.a
    j += run.b
  }
  return {
    type: 'modified',
    clause: after.clause ?? before.clause,
    parts,
    before: sideOf(before.words, oldWords),
    after: sideOf(after.words, newWords),
    carets,
  }
}

function rewordedPiece(before: Sentence, after: Sentence): Piece {
  const edges = isNote(before) || isNote(after)
    ? null
    : { start: { before: above(before.words[0]), after: above(after.words[0]) }, end: { before: below(before.words.at(-1)!), after: below(after.words.at(-1)!) } }
  return { draft: reworded(before, after), edges }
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

/**
 * Text that only one document has, as changes. `prev` and `next` are the sentences, in the other document, between
 * which it would be: one mark goes there, and its rows are cut there in that document.
 */
function oneSided(type: 'added' | 'removed', sentences: readonly Sentence[], { prev, next }: { prev: Sentence | null; next: Sentence | null }): Piece[] {
  const [own, other]: [Side, Side] = type === 'added' ? ['after', 'before'] : ['before', 'after']
  const caret = prev ? caretAt(other, prev.words, prev.words.length) : next ? caretAt(other, next.words, 0) : null
  const spot = prev ? below(prev.words.at(-1)!) : next ? above(next.words[0]) : null
  return byClause(sentences).map((group) => {
    const words = wordsOf(group)
    const side = wholeSide(words)
    const draft: Draft = {
      type,
      clause: group[0].clause,
      parts: [{ op: type, text: side.text }],
      before: own === 'before' ? side : null,
      after: own === 'after' ? side : null,
      carets: caret ? [caret] : [],
    }
    const edges = isNote(group[0]) ? null : { start: bySide(own, above(words[0]), spot), end: bySide(own, below(words.at(-1)!), spot) }
    return { draft, edges }
  })
}

/** The same words cut into sentences differently, as when a paragraph is split in two. */
const isCutAnew = (before: readonly Sentence[], after: readonly Sentence[]): boolean => joinKeys(wordsOf(before)) === joinKeys(wordsOf(after))

/** Sentences of `from` up to the next paired one, as changes, in order with the pairs themselves. */
function changesOfGap(gap: Gap, isMoved: (s: Sentence) => boolean): Piece[] {
  const before = gap.before.filter((s) => !isMoved(s))
  const after = gap.after.filter((s) => !isMoved(s))
  if (isCutAnew(before, after)) return []
  const pieces: Piece[] = []
  let [i, j] = [0, 0]
  for (const [p, q] of [...pairSentences({ before, after }), [before.length, after.length] as [number, number]]) {
    pieces.push(
      ...oneSided('removed', before.slice(i, p), { prev: after[j - 1] ?? gap.lead.after, next: after[j] ?? gap.trail.after }),
      ...oneSided('added', after.slice(j, q), { prev: before[p - 1] ?? gap.lead.before, next: before[p] ?? gap.trail.before }),
    )
    if (p < before.length && q < after.length) pieces.push(rewordedPiece(before[p], after[q]))
    i = p + 1
    j = q + 1
  }
  return pieces
}

/** The sentences of a gap that became no sentence of the other side of it: they came, went, or stand somewhere else. */
function leftOver({ before, after }: Gap): Pick<Gap, 'before' | 'after'> {
  const pairs = pairSentences({ before, after })
  const [paired, pairedNow] = [new Set(pairs.map(([i]) => i)), new Set(pairs.map(([, j]) => j))]
  return { before: before.filter((_, i) => !paired.has(i)), after: after.filter((_, j) => !pairedNow.has(j)) }
}

/** Sentences that left one place and turned up in another, unchanged or reworded, each matched with one twin. */
async function findMoves(a: readonly Sentence[], b: readonly Sentence[], gaps: readonly Gap[]): Promise<Map<Sentence, Sentence>> {
  const [old, now] = [createPassageIndex(a), createPassageIndex(b)]
  const place = (all: readonly Sentence[]) => new Map(all.map((s, at) => [s, at]))
  const [oldAt, nowAt] = [place(a), place(b)]
  const moves = new Map<Sentence, Sentence>()
  /** Looks for each of `gone` among `came`: each is matched once, the most alike first. */
  async function match(gone: readonly Sentence[], came: readonly Sentence[], isTwin: (share: number) => boolean) {
    const free = new Set(came.map((s) => nowAt.get(s)!))
    const found = await inTurns(gone, (s) => {
      const hit = findPassage(old, oldAt.get(s)!, now, (at) => free.has(at))
      return hit && isTwin(hit.share) ? [{ s, share: hit.share }] : []
    })
    for (const { s } of found.sort((x, y) => y.share - x.share)) {
      const hit = findPassage(old, oldAt.get(s)!, now, (at) => free.has(at))
      if (!hit || !isTwin(hit.share)) continue
      free.delete(hit.at)
      moves.set(s, b[hit.at])
    }
  }
  // Text that is still the same comes first, so that a reworded sentence never takes its place.
  await match(gaps.flatMap((g) => g.before), gaps.flatMap((g) => g.after), (share) => share === 1)
  const taken = new Set(moves.values())
  const rest = await inTurns(gaps, (g) => [leftOver({ ...g, before: g.before.filter((s) => !moves.has(s)), after: g.after.filter((s) => !taken.has(s)) })])
  await match(rest.flatMap((g) => g.before), rest.flatMap((g) => g.after), () => true)
  return moves
}

const movedDraft = (before: Sentence, after: Sentence): Draft => ({ ...reworded(before, after), type: 'moved', clause: after.clause })

/** How much of the older text is still where it was, from 0 to 1, word by word. */
function shareInPlace(a: readonly Sentence[], steps: readonly Step[], drafts: readonly Draft[], isMoved: (s: Sentence) => boolean): number {
  const size = (text: string) => text.split(/\s+/).filter(Boolean).length
  const all = a.reduce((sum, s) => sum + s.words.length, 0)
  const same = steps.reduce((sum, step) => {
    if ('same' in step) return sum + step.same[0].words.length
    const [before, after] = [step.gap.before, step.gap.after].map((side) => side.filter((s) => !isMoved(s)))
    return sum + (isCutAnew(before, after) ? wordsOf(before).length : 0)
  }, 0)
  const kept = drafts.filter((d) => d.type === 'modified').flatMap((d) => d.parts).reduce((sum, p) => sum + (p.op === 'same' ? size(p.text) : 0), 0)
  return all === 0 ? 1 : Math.min(1, (same + kept) / all)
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
  const { steps, anchors } = splitIntoSteps(a, b)
  await nextTurn()
  const moves = await findMoves(a, b, steps.flatMap((step) => ('gap' in step ? [step.gap] : [])))
  const movedTo = new Map([...moves].map(([from, to]) => [to, from]))
  const isMoved = (s: Sentence) => moves.has(s) || movedTo.has(s)
  const pieces = await inTurns(steps, (step): Piece[] => {
    if ('same' in step) return samePiece(step)
    // Text that moved is out of reading order in one of the documents, so it gets no row of its own.
    return [
      ...changesOfGap(step.gap, isMoved),
      ...step.gap.after.filter((s) => movedTo.has(s)).map((s) => ({ draft: movedDraft(movedTo.get(s)!, s), edges: null })),
    ]
  })
  const changes: Change[] = []
  const cuts: RowCut[] = []
  for (const piece of pieces) {
    if ('cut' in piece) {
      cuts.push(piece.cut)
      continue
    }
    const change: Change = { id: changes.length + 1, ...piece.draft }
    changes.push(change)
    if (piece.edges) cuts.push({ ...piece.edges.start, opens: change.id }, { ...piece.edges.end, opens: null })
  }
  const count = (type: ChangeType) => changes.filter((c) => c.type === type).length
  return {
    changes,
    counts: { added: count('added'), removed: count('removed'), modified: count('modified'), moved: count('moved') },
    inPlace: shareInPlace(a, steps, changes, isMoved),
    anchors: thinned(anchors),
    rows: alignRows(cuts, before, after),
    textBoxes: { before: textBoxesOf(before), after: textBoxesOf(after) },
  }
}
