/**
 * How the guideline library lays out a guideline's categories. A category is "Section > Subsection" (two levels,
 * as Excel imports are) or a single name (one level, as the AI drafts are). A two-level section gets a title over
 * numbered rows; a one-level section is a single row, so its name is not shown twice.
 */

const LEVEL_JOIN = ' > '

/** A number at the start of a name, perhaps after a label word: "7. Default settings", "Standard 7:", "3.1 Sign-up". */
const OWN_NUMBER = /^\s*(?:(?:standard|section|chapter|part|article|principle|use\s+case)\s+)?\d/i

export interface LibraryRow {
  /** The category the row opens. */
  category: string
  label: string
}

export type LibraryBlock =
  | { kind: 'section'; title: string; rows: LibraryRow[] }
  | { kind: 'rows'; rows: LibraryRow[] }

interface Section {
  name: string
  categories: string[]
}

/** Categories grouped by their first part, in order of first appearance. */
function sectionsOf(categories: readonly string[]): Section[] {
  return categories.reduce<Section[]>((sections, category) => {
    const name = category.split(LEVEL_JOIN)[0]
    const index = sections.findIndex((s) => s.name === name)
    if (index === -1) return [...sections, { name, categories: [category] }]
    return sections.map((s, i) => (i === index ? { ...s, categories: [...s.categories, category] } : s))
  }, [])
}

const isOneLevel = (section: Section): boolean =>
  section.categories.length === 1 && !section.categories[0].includes(LEVEL_JOIN)

/** The row's name under its section title: the levels after the first, or the whole category when it has one. */
const subName = (category: string): string =>
  category.includes(LEVEL_JOIN) ? category.split(LEVEL_JOIN).slice(1).join(' → ') : category

/** The blocks to show, numbering sections by position unless a one-level section carries its own number. */
export function librarySections(categories: readonly string[]): LibraryBlock[] {
  return sectionsOf(categories).reduce<LibraryBlock[]>((blocks, section, index) => {
    const position = index + 1
    if (!isOneLevel(section)) {
      const rows = section.categories.map((category, i) => ({ category, label: `${position}.${i + 1} ${subName(category)}` }))
      return [...blocks, { kind: 'section', title: `${position}. ${section.name}`, rows }]
    }
    const category = section.categories[0]
    const row = { category, label: OWN_NUMBER.test(category) ? category : `${position}. ${category}` }
    const last = blocks[blocks.length - 1]
    // One-level sections that follow each other share a block, so they sit together without titles.
    return last?.kind === 'rows'
      ? [...blocks.slice(0, -1), { kind: 'rows', rows: [...last.rows, row] }]
      : [...blocks, { kind: 'rows', rows: [row] }]
  }, [])
}
