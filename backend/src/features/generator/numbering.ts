/**
 * Groups generated checks under the section heading Claude reports for each, names each category after that
 * heading and numbers the items, so numbers can never skip or clash. Spellings of one heading are merged (the
 * first spelling is kept); the same words under different printed numbers stay separate sections.
 */

const HEADING_MAX = 120
const GENERAL = 'General'
/** A label that may come before a section's number, such as "Standard 4" or "Use case 7". */
const LABEL = String.raw`(?:(?:standard|section|chapter|part|article|principle|use\s+case)\s+)?`
/** A whole number of 1-3 digits at the start, ending at punctuation or a space; a dotted number ("3.1") is not read. */
const PRINTED_NUMBER = new RegExp(String.raw`^\s*${LABEL}0*(\d{1,3})(?=$|[\s.:),\-\u2013\u2014])(?!\.\d)`, 'i')
/** The label and number (dotted or not) at the start of a heading, with the punctuation after it. */
const LEADING_NUMBER = new RegExp(String.raw`^\s*${LABEL}\d+(?:\.\d+)*\s*[.:)\-\u2013\u2014]?\s*`, 'i')

/** The section number printed at the start of a heading ("4. Data", "Standard 4: Data", "Use case 07"), if any. */
export function printedNumber(heading: string): string | null {
  const match = PRINTED_NUMBER.exec(heading.normalize('NFKC'))
  return match ? String(Number(match[1])) : null
}

const lettersAndDigits = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, '')

/** What two spellings of one heading share: its words without the number, case, punctuation or "&". */
export function sectionKey(heading: string): string {
  const plain = heading.normalize('NFKC').toLowerCase().replace(/&/g, ' and ')
  return lettersAndDigits(plain.replace(LEADING_NUMBER, '')) || lettersAndDigits(plain)
}

interface Group<T> {
  heading: string
  key: string
  number: string | null
  members: T[]
}

const tidyHeading = (raw: string): string => raw.trim().slice(0, HEADING_MAX).trim() || GENERAL

/** Sections in order of first appearance, each holding its checks in reply order. */
function groupBySection<T extends { section: string }>(items: readonly T[]): Group<T>[] {
  const groups: Group<T>[] = []
  for (const item of items) {
    // Keyed on the heading as shown, so a blank heading and "General" are one section.
    const key = sectionKey(tidyHeading(item.section))
    const number = printedNumber(item.section)
    const index = groups.findIndex((g) => g.key === key && (g.number === null || number === null || g.number === number))
    if (index === -1) {
      groups.push({ heading: tidyHeading(item.section), key, number, members: [item] })
      continue
    }
    const group = groups[index]
    groups[index] = { ...group, number: group.number ?? number, members: [...group.members, item] }
  }
  return groups
}

/** The document's own section numbers when every section has a different one; otherwise 1, 2, 3 in order. */
function sectionNumbers(groups: readonly Group<unknown>[]): string[] {
  const printed = groups.map((g) => g.number)
  const usable = printed.every((n) => n !== null) && new Set(printed).size === printed.length
  return usable ? (printed as string[]) : groups.map((_, i) => String(i + 1))
}

/** The checks grouped by section, each with its section heading as category and a "section.position" number. */
export function numberSections<T extends { section: string }>(
  items: readonly T[],
): (Omit<T, 'section'> & { category: string; itemCode: string })[] {
  const groups = groupBySection(items)
  const numbers = sectionNumbers(groups)
  return groups.flatMap((group, g) =>
    group.members.map(({ section: _section, ...rest }, position) => ({
      ...rest,
      category: group.heading,
      itemCode: `${numbers[g]}.${position + 1}`,
    })),
  )
}
