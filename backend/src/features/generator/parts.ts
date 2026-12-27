/**
 * Cuts a guideline's text into parts for step one, so each requirements request gets a part small enough for its
 * reply. Parts follow the document's own sections where they can be found, and paragraph breaks otherwise. Joining
 * the parts back together always gives the original text.
 */
import { normaliseForMatch } from '../evidence/quotes.js'

export interface SectionStart {
  heading: string
  /** The first words of the section, copied from the document. */
  start: string
}

export interface LocatedSection {
  heading: string
  /** Where the section starts in the original text. */
  at: number
}

export interface Part {
  text: string
  /** The heading of the section the part starts in; '' before the first heading or when unknown. */
  section: string
}

/** The text as the quote check compares it (whitespace collapsed, quotes and dashes unified), with each character's place in the original. */
function looseText(text: string): { loose: string; origin: number[] } {
  const chars: string[] = []
  const origin: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
        chars.push(' ')
        origin.push(i)
      }
      continue
    }
    for (const unit of normaliseForMatch(ch).split('')) {
      chars.push(unit)
      origin.push(i)
    }
  }
  return { loose: chars.join(''), origin }
}

/** Finds each section's start in the text, each after the one before; starts that can't be found there are left out. */
export function locateSections(text: string, starts: readonly SectionStart[]): LocatedSection[] {
  const { loose, origin } = looseText(text)
  const found: LocatedSection[] = []
  let from = 0
  for (const { heading, start } of starts) {
    const wanted = normaliseForMatch(start)
    if (wanted.length === 0) continue
    const index = loose.indexOf(wanted, from)
    if (index === -1) continue
    found.push({ heading, at: origin[index] })
    from = index + wanted.length
  }
  return found
}

/** The longest first piece of at most maxChars: up to a blank line, else a line break, else a space, else a hard cut. */
function cutPoint(window: string): number {
  for (const mark of ['\n\n', '\n', ' ']) {
    const at = window.lastIndexOf(mark)
    if (at > 0) return at + mark.length
  }
  return window.length
}

export function splitBySize(text: string, maxChars: number, section = ''): Part[] {
  const parts: Part[] = []
  let position = 0
  while (text.length - position > maxChars) {
    const cut = cutPoint(text.slice(position, position + maxChars))
    parts.push({ text: text.slice(position, position + cut), section })
    position += cut
  }
  if (position < text.length || parts.length === 0) parts.push({ text: text.slice(position), section })
  return parts
}

/** Groups whole sections, in order, into parts of at most maxChars; text before the first section is a part of its own. */
export function splitIntoParts(text: string, sections: readonly LocatedSection[], maxChars: number): Part[] {
  if (sections.length === 0) return splitBySize(text, maxChars)
  const preface = sections[0].at > 0 ? splitBySize(text.slice(0, sections[0].at), maxChars) : []
  const segments = sections.map((section, index) => ({
    text: text.slice(section.at, sections[index + 1]?.at ?? text.length),
    section: section.heading,
  }))
  const grouped = segments.reduce<Part[]>((parts, segment) => {
    if (segment.text.length > maxChars) return [...parts, ...splitBySize(segment.text, maxChars, segment.section)]
    const last = parts[parts.length - 1]
    return last !== undefined && last.text.length + segment.text.length <= maxChars
      ? [...parts.slice(0, -1), { ...last, text: last.text + segment.text }]
      : [...parts, segment]
  }, [])
  return [...preface, ...grouped]
}
