/**
 * Normalises text for quote matching: NFKC, curly quotes to straight, dashes
 * to "-", whitespace collapsed, case kept.
 *
 * Must stay pure and self-contained (no imports or outside references): it is
 * serialised into the browser with page.evaluate.
 */
export function normaliseForMatch(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

const MIN_QUOTE_WORDS = 3
const WORD_CHAR = /[\p{L}\p{N}]/u

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && ch !== '' && WORD_CHAR.test(ch)
}

const hasEnoughWords = (q: string): boolean => q.split(' ').filter((t) => WORD_CHAR.test(t)).length >= MIN_QUOTE_WORDS

/** Where the normalised quote ends at its first occurrence from "from" that starts and ends on word boundaries, or -1. */
function endOfMatch(q: string, passage: string, from: number): number {
  for (let next = from; ; ) {
    const at = passage.indexOf(q, next)
    if (at === -1) return -1
    const before = at > 0 ? passage[at - 1] : undefined
    const after = passage[at + q.length]
    const startOk = !isWordChar(before) || !isWordChar(q[0])
    const endOk = !isWordChar(after) || !isWordChar(q[q.length - 1])
    if (startOk && endOk) return at + q.length
    next = at + 1
  }
}

/**
 * A quote is verified only if it has at least 3 tokens containing a letter or
 * digit and appears verbatim (after normalising) in the passage, starting and
 * ending on word boundaries. Every occurrence is checked, not just the first.
 *
 * A quote that leaves words out with "..." (or "…") is verified when each of its
 * parts has at least 3 such tokens and appears verbatim, in the same order, and
 * no cut could change what it says: a cut between parts starts after a whole
 * sentence and the next part starts like a sentence, and the text left out
 * (between parts, or up to a sentence end at either end) holds no negation.
 */
export function isQuoteVerified(quote: string, passageText: string): boolean {
  const q = normaliseForMatch(quote)
  const passage = normaliseForMatch(passageText)
  if (hasEnoughWords(q) && endOfMatch(q, passage, 0) !== -1) return true
  if (!q.includes('...')) return false
  // "hidden.…" reads "hidden....": the sentence keeps its full stop, the last three dots are the cut.
  const pieces = q.split(/\.\.\.(?!\.)/).map((piece) => piece.trim())
  const parts = pieces.filter((piece) => piece !== '')
  if (parts.length === 0 || !parts.every(hasEnoughWords)) return false
  const cutBefore = pieces[0] === ''
  const cutAfter = pieces[pieces.length - 1] === ''
  let from = 0
  let previousEnd = -1
  for (const [i, part] of parts.entries()) {
    const end = endOfMatch(part, passage, from)
    if (end === -1) return false
    const begin = end - part.length
    if (i > 0) {
      const joinsSentences = SENTENCE_END.test(parts[i - 1]) && STARTS_SENTENCE.test(part)
      if (!joinsSentences || NEGATION.test(passage.slice(previousEnd, begin))) return false
    }
    previousEnd = end
    from = end
  }
  const first = parts[0]
  const firstBegin = endOfMatch(first, passage, 0) - first.length
  if (cutBefore && (!STARTS_SENTENCE.test(first) || NEGATION.test(sentenceBefore(passage, firstBegin)))) return false
  if (cutAfter && NEGATION.test(sentenceAfter(passage, previousEnd))) return false
  return true
}

const SENTENCE_END = /[.!?:]["')]*$/
const STARTS_SENTENCE = /^["'(]*[\p{Lu}\p{N}]/u
const NEGATION = /\b(?:not|no|never|none|nobody|nothing|without|off|cannot|disabled?)\b|n't\b/i

/** The text of the sentence before "at", from its start. */
function sentenceBefore(passage: string, at: number): string {
  const head = passage.slice(0, at)
  const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  return head.slice(stop + 1)
}

/** The rest of the sentence after "at". */
function sentenceAfter(passage: string, at: number): string {
  const tail = passage.slice(at)
  const stop = tail.search(/[.!?](?:\s|$)/)
  return stop === -1 ? tail : tail.slice(0, stop)
}
