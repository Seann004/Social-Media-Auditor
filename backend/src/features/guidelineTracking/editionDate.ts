import { readableText } from './pdfText.js'
import type { PdfText } from './types.js'

/** The opening pages: the title page and its notes. Measured on the saved EDPB and ONSA PDFs, the date is well inside. */
const OPENING_CHARS = 6000
/** How far before a date the word that says what it is can be. */
const LEAD_CHARS = 40

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const MONTH = `(${MONTHS.join('|')})`
const DATES = new RegExp(
  [`\\b(\\d{1,2})\\s+${MONTH}\\s+(\\d{4})\\b`, `\\b${MONTH}\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, `\\b${MONTH}\\s+(\\d{4})\\b`, `\\b(\\d{4})-(\\d{2})-(\\d{2})\\b`].join('|'),
  'gi',
)
/** A date next to one of these is when the document came out. */
const PUBLISHED = /\b(adopted|published|publication|issued|dated?)\b/i
/** And next to one of these, when it starts to apply: that is not its edition. */
const APPLIES = /\b(effective|enforcement|force|apply|applies)\b/i

const two = (n: number): string => String(n).padStart(2, '0')

/** 'YYYY-MM-DD', or 'YYYY-MM' without a day. Null for a date that does not exist. */
function dateOf(m: RegExpMatchArray): string | null {
  const month = (name: string) => MONTHS.indexOf(name.toLowerCase()) + 1
  const [year, mon, day] =
    m[1] ? [+m[3], month(m[2]), +m[1]]
    : m[4] ? [+m[6], month(m[4]), +m[5]]
    : m[7] ? [+m[8], month(m[7]), null]
    : [+m[9], +m[10], +m[11]]
  if (mon < 1 || mon > 12) return null
  if (day === null) return `${year}-${two(mon)}`
  const at = new Date(Date.UTC(year, mon - 1, day))
  return at.getUTCMonth() === mon - 1 && at.getUTCDate() === day ? `${year}-${two(mon)}-${two(day)}` : null
}

/**
 * When the edition was published, as printed on its opening pages: "Adopted on 14 March 2022", "Date of Publication:
 * 22 May 2026". A date when it starts to apply is not taken, nor one after today. Null when none is printed.
 */
export function printedDate(text: PdfText, today: string): string | null {
  for (const line of readableText(text).slice(0, OPENING_CHARS).split('\n')) {
    for (const m of line.matchAll(DATES)) {
      const lead = line.slice(Math.max(0, (m.index ?? 0) - LEAD_CHARS), m.index)
      if (!PUBLISHED.test(lead) || APPLIES.test(lead)) continue
      const date = dateOf(m)
      if (date !== null && date <= today) return date
    }
  }
  return null
}
