/**
 * A free quality report on a generated checklist, worked out from its items and the document text, so an admin
 * can see where it needs a look before saving. Each measure flags items to look at; none is a verdict.
 */
import { normaliseForMatch } from '../evidence/quotes.js'
import type { RequirementCoverage } from './coverage.js'
import type { Severity } from './severity.js'

export interface QualityItem {
  id: string
  text: string
  category: string
  severity: Severity
  checkKind: 'list' | 'single'
  verbatimClauseText: string
  quoteFound: boolean
}

export interface QualityReport {
  quotes: { found: number; total: number }
  /** Single checks whose question may ask about several things. */
  severalThings: string[]
  /** Pairs of questions that are nearly the same. */
  repeats: { first: string; second: string }[]
  /** Groups of 3 or more checks that each quote one bullet of the same list. */
  splitLists: string[][]
  categories: { total: number; oneItem: string[] }
  severity: Record<Severity, number>
  /** Which step-one requirements got a check; missing from runs made before two-step extraction. */
  requirements?: RequirementCoverage
}

// The joined-question measure used for the earlier baselines: a leading condition, brackets and example lists are
// not counted; three or more commas, " and " or " or " mean the question may ask about several things.
const LEADING_CONDITION = /^\s*(if|where|when|for)\b[^,:?]*[,:]\s*/i
const BRACKETS = /\([^)]*\)/g
const EXAMPLES = /\b(such as|for example|for instance|including|e\.g\.|like)\b[^?;]*?(?=(,\s*(and|or)?\s*(is|are|does|do|has|have|can)\b)|\?|$)/gi
const SEPARATORS = /,| and | or /g
const SEVERAL = 3

export function mayAskSeveralThings(question: string): boolean {
  const kept = ` ${question.trim()}`.replace(LEADING_CONDITION, ' ').replace(BRACKETS, ' ').replace(EXAMPLES, ' ')
  return (kept.match(SEPARATORS) ?? []).length >= SEVERAL
}

const AGE_RANGE = /\b\d{1,2}\s*(?:-|\u2013|to)\s*\d{1,2}\b/g
const COMMON = new Set(
  ('a an the of to and or in on for is are was were be been does do did with that this these those by it its their they ' +
    'them any all as at from has have if not no can could should must may will would there which who what when where how ' +
    'so than then into about other such each every only also your you we our service services child children user users ' +
    'aged age ages years year old olds').split(' '),
)
const MIN_WORDS = 3
const SAME = 0.8

/** The question's distinctive words: no age ranges, no common words. */
function contentWords(question: string): Set<string> {
  const words = question.normalize('NFKC').toLowerCase().replace(AGE_RANGE, ' ').split(/[^\p{L}\p{N}]+/u)
  return new Set(words.filter((word) => word !== '' && !COMMON.has(word)))
}

function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const shared = [...a].filter((word) => b.has(word)).length
  return shared / (a.size + b.size - shared)
}

function findRepeats(items: readonly QualityItem[]): QualityReport['repeats'] {
  const judged = items.map((item) => ({ id: item.id, words: contentWords(item.text) })).filter((q) => q.words.size >= MIN_WORDS)
  return judged.flatMap((a, i) =>
    judged.slice(i + 1).flatMap((b) => (overlap(a.words, b.words) >= SAME ? [{ first: a.id, second: b.id }] : [])),
  )
}

const BULLET = /[\u2022\u25E6\u25AA\u25CF\u2023\u2043\uF0B7\uF0A7]/g
/** Bullets closer than this belong to one list; the last bullet of a list runs this far. */
const BULLET_SPAN = 600
const SPLIT_LIST = 3

interface Bullet {
  list: number
  start: number
  end: number
}

/** Every bullet in the document, with the list it belongs to and the text it covers. */
function bulletsOf(doc: string): Bullet[] {
  const marks = [...doc.matchAll(BULLET)].map((match) => match.index ?? 0)
  let list = 0
  return marks.map((start, i) => {
    if (i > 0 && start - marks[i - 1] >= BULLET_SPAN) list += 1
    const next = marks[i + 1]
    const end = next !== undefined && next - start < BULLET_SPAN ? next : Math.min(doc.length, start + BULLET_SPAN)
    return { list, start, end }
  })
}

/** The quote's first part (before any "..." cut), as it reads in the normalised document. */
function quoteStart(quote: string): string {
  return normaliseForMatch(quote).split('...').map((part) => part.trim()).find((part) => part !== '') ?? ''
}

/** The bullet that a passage at this place lies wholly inside, if any. Bullets are in order and never overlap. */
function bulletAt(bullets: readonly Bullet[], at: number, length: number): Bullet | undefined {
  let lo = 0
  let hi = bullets.length - 1
  let last = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (bullets[mid].start <= at) {
      last = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  const bullet = last === -1 ? undefined : bullets[last]
  return bullet !== undefined && at + length <= bullet.end ? bullet : undefined
}

/** The first bullet the text is found in, looking at every place it occurs: documents repeat passages. */
function bulletOf(doc: string, bullets: readonly Bullet[], part: string): Bullet | undefined {
  for (let at = doc.indexOf(part); at !== -1; at = doc.indexOf(part, at + 1)) {
    const bullet = bulletAt(bullets, at, part.length)
    if (bullet !== undefined) return bullet
  }
  return undefined
}

function findSplitLists(items: readonly QualityItem[], documentText: string): string[][] {
  const doc = normaliseForMatch(documentText)
  const bullets = bulletsOf(doc)
  const byList = new Map<number, string[]>()
  for (const item of items) {
    const part = quoteStart(item.verbatimClauseText)
    const bullet = part === '' ? undefined : bulletOf(doc, bullets, part)
    if (bullet) byList.set(bullet.list, [...(byList.get(bullet.list) ?? []), item.id])
  }
  return [...byList.values()].filter((ids) => ids.length >= SPLIT_LIST)
}

function categoryCounts(items: readonly QualityItem[]): QualityReport['categories'] {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  return { total: counts.size, oneItem: [...counts].filter(([, n]) => n === 1).map(([name]) => name) }
}

function severitySpread(items: readonly QualityItem[]): Record<Severity, number> {
  const count = (severity: Severity) => items.filter((item) => item.severity === severity).length
  return { critical: count('critical'), major: count('major'), minor: count('minor') }
}

export function buildQualityReport(items: readonly QualityItem[], documentText: string, coverage?: RequirementCoverage): QualityReport {
  return {
    quotes: { found: items.filter((item) => item.quoteFound).length, total: items.length },
    severalThings: items.filter((item) => item.checkKind === 'single' && mayAskSeveralThings(item.text)).map((item) => item.id),
    repeats: findRepeats(items),
    splitLists: findSplitLists(items, documentText),
    categories: categoryCounts(items),
    severity: severitySpread(items),
    ...(coverage === undefined ? {} : { requirements: coverage }),
  }
}
