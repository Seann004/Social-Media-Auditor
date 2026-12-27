/**
 * Fixed measures for items that ask for an opinion: how old a reader must be, how many clicks a page is away, and how two
 * buttons compare. Plain arithmetic, so the same screen always gives the same answer.
 */

/** A text for a 14-year-old, a page in 3 clicks, a button at least 0.8 of the other's size, and WCAG AA contrast. */
export const LIMITS = { readingAge: 14, clicks: 3, sizeRatio: 0.8, contrast: 4.5 } as const

/** Shorter texts give a number that says nothing. */
const MIN_WORDS = 100
/** A US school grade is about the age less five. */
const AGE_AT_GRADE_0 = 5
/** Words that make up a good share of any English text; the measure is made for English alone. */
const COMMON = new Set('the and to of in is you your are for it that this with on or can be we not any by from as an our if'.split(' '))
const COMMON_SHARE = 0.12

const WORD = /[a-z]+(?:'[a-z]+)*/g

function syllablesOf(word: string): number {
  const groups = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(/[aeiouy]{1,2}/g)
  return Math.max(1, groups?.length ?? 1)
}

/** The age at which a reader follows the text (Flesch-Kincaid). Null for a short text or one that isn't English. */
export function readingAge(text: string): number | null {
  const words = text.toLowerCase().match(WORD) ?? []
  if (words.length < MIN_WORDS || words.filter((w) => COMMON.has(w)).length / words.length < COMMON_SHARE) return null
  const sentences = Math.max(1, text.split(/[.!?]+(?:\s|$)|\n{2,}/).filter((s) => s.trim() !== '').length)
  const syllables = words.reduce((sum, w) => sum + syllablesOf(w), 0)
  const grade = 0.39 * (words.length / sentences) + 11.8 * (syllables / words.length) - 15.59
  return Math.max(AGE_AT_GRADE_0, Math.round(grade + AGE_AT_GRADE_0))
}

/** The fewest clicks between two pages. `links`: the addresses each page links to. Null when no way is known. */
export function clicksTo(links: ReadonlyMap<string, readonly string[]>, from: string, to: string): number | null {
  const seen = new Set([from])
  let front = [from]
  for (let clicks = 0; front.length > 0; clicks++) {
    if (front.includes(to)) return clicks
    front = [...new Set(front.flatMap((at) => links.get(at) ?? []))].filter((at) => !seen.has(at))
    front.forEach((at) => seen.add(at))
  }
  return null
}

export interface ButtonLook {
  width: number
  height: number
  /** As the browser gives them: "rgb(0, 0, 0)". */
  color: string
  background: string
}

const RGB = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*1(?:\.0+)?)?\)$/

function luminanceOf(color: string): number | null {
  const parts = RGB.exec(color.trim())
  if (parts === null) return null
  const [r, g, b] = parts.slice(1, 4).map((n) => {
    const share = Number(n) / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastOf({ color, background }: ButtonLook): number | null {
  const [text, behind] = [luminanceOf(color), luminanceOf(background)]
  if (text === null || behind === null) return null
  return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05)
}

/** The smaller button's share of the larger one, and each one's contrast. Null when a colour or size can't be read. */
export function sizeAndContrast(a: ButtonLook, b: ButtonLook): { sizeRatio: number; contrastA: number; contrastB: number } | null {
  const [contrastA, contrastB] = [contrastOf(a), contrastOf(b)]
  const [areaA, areaB] = [a.width * a.height, b.width * b.height]
  if (contrastA === null || contrastB === null || areaA <= 0 || areaB <= 0) return null
  return { sizeRatio: Math.min(areaA, areaB) / Math.max(areaA, areaB), contrastA, contrastB }
}
