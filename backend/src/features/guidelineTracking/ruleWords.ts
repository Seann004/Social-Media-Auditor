/** Words of rules that can be weighed without AI: how strongly something is required, and the limits it sets. */

export interface Duty {
  text: string
  /** 4 required, 3 recommended, 2 encouraged, 1 allowed, 0 not needed. */
  level: number
  /** True when the rule says not to do something. */
  forbids: boolean
}

export interface Quantity {
  text: string
  amount: number
  /** Time in hours, or the unit as written. Null for a bare number. */
  unit: 'hours' | 'working hours' | string | null
  /** The sentence before and after the number. */
  left: string
  right: string
}

export interface RuleText {
  duties: readonly Duty[]
  quantities: readonly Quantity[]
  /** Everything else, so that two texts with the same rest differ only in duties and quantities. */
  rest: string
}

/** The first entry that fits wins, so the longer forms of a word come before the word itself. */
const DUTIES: readonly { words: string; level: number; forbids: boolean }[] = [
  { words: '(?:shall|must|will|may|should) not be (?:required|obliged) to|no longer (?:has|have|needs?|required|obliged) to|(?:is|are) no longer (?:required|obliged) to', level: 0, forbids: false },
  { words: "must not|mustn't|shall not|may not|cannot|can not|(?:is|are) not (?:allowed|permitted) to", level: 4, forbids: true },
  { words: 'should not|ought not to', level: 3, forbids: true },
  { words: '(?:need|needs) not|do(?:es)? not (?:have|need) to|(?:is|are) not (?:required|obliged|expected) to', level: 0, forbids: false },
  { words: '(?:must|shall|will) be (?:required|obliged) to|must|shall|(?:has|have) to|(?:is|are) (?:required|obliged) to|needs? to', level: 4, forbids: false },
  { words: 'should|ought to|(?:is|are) expected to', level: 3, forbids: false },
  { words: '(?:is|are) (?:encouraged|advised|recommended) to', level: 2, forbids: false },
  { words: 'may|(?:is|are) (?:allowed|permitted) to', level: 1, forbids: false },
]
const DUTY_WORDS = DUTIES.map((d) => `(${d.words})`).join('|')

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20, thirty: 30, sixty: 60, ninety: 90,
}
const HOURS: Readonly<Record<string, number>> = { second: 1 / 3600, minute: 1 / 60, hour: 1, day: 24, week: 168, month: 730, year: 8760 }
const NUMBER = String.raw`\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)*`
const UNIT = String.raw`(?:(working|business|calendar) )?(second|minute|hour|day|week|month|year)s?|percent|%`
const TOKENS = new RegExp(String.raw`\b(?:${DUTY_WORDS})\b|(?<![\w.])(${NUMBER}|${Object.keys(NUMBER_WORDS).join('|')})(?:[ -]?(${UNIT})(?!\w))?(?![\w])`, 'g')

const DUTY_GROUPS = DUTIES.length
const CONTEXT_CHARS = 45

const plain = (text: string): string => text.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
const amountOf = (said: string): number => NUMBER_WORDS[said] ?? Number(said.replace(/,/g, ''))

/** Takes a sentence apart into its duties, its quantities and the rest. */
export function readRule(text: string): RuleText {
  const source = plain(text)
  const duties: Duty[] = []
  const quantities: Quantity[] = []
  const rest = source.replace(TOKENS, (found: string, ...groups: unknown[]) => {
    const at = groups.findIndex((g, i) => i < DUTY_GROUPS && g !== undefined)
    if (at !== -1) {
      duties.push({ text: found, level: DUTIES[at].level, forbids: DUTIES[at].forbids })
      return ' § '
    }
    const [said, unit, kind, period] = groups.slice(DUTY_GROUPS) as (string | undefined)[]
    const offset = groups.find((g): g is number => typeof g === 'number') ?? 0
    const isTime = period !== undefined
    quantities.push({
      text: found,
      amount: amountOf(said ?? '') * (isTime ? HOURS[period] : 1),
      unit: isTime ? (kind === 'working' || kind === 'business' ? 'working hours' : 'hours') : (unit ?? null),
      left: source.slice(Math.max(0, offset - CONTEXT_CHARS), offset),
      right: source.slice(offset + found.length, offset + found.length + CONTEXT_CHARS),
    })
    return ' # '
  })
  // Signs that carry a meaning stay: "< 13" is not "> 13".
  return { duties, quantities, rest: rest.replace(/[^\p{L}\p{N}§#<>≤≥=$€£]+/gu, ' ').trim() }
}
