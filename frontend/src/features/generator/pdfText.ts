/**
 * Turns a PDF's text, as pdf.js gives it, into the text sent for checklist extraction. Each page keeps its lines;
 * page furniture is dropped: a line found among the first or last three lines of at least 30% of the pages (and at
 * least 3), compared with its digits masked, such as a running header with its page number or a bare page number.
 * A word split by a hyphen at a line end is joined back, keeping the hyphen ("risk-" + "based" gives "risk-based").
 * Pages are separated by a blank line.
 */

interface Run {
  str: string
  hasEOL: boolean
  y: number | undefined
}

/** A pdf.js text item, or null for anything else (marked-content entries, missing text). */
function readRun(raw: unknown): Run | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { str, hasEOL, transform } = raw as Record<string, unknown>
  if (typeof str !== 'string') return null
  const y = Array.isArray(transform) && typeof transform[5] === 'number' ? transform[5] : undefined
  return { str, hasEOL: hasEOL === true, y }
}

/** A change of height bigger than this starts a new line. */
const LINE_SHIFT = 2

const joinRun = (line: string, str: string): string =>
  line === '' || /\s$/.test(line) || /^\s/.test(str) ? line + str : `${line} ${str}`

/** A page's text pieces as lines: a new line after an end-of-line mark or when the height on the page changes. */
export function pageLines(runs: readonly unknown[]): string[] {
  const lines: string[] = []
  let line = ''
  let lastY: number | undefined
  const finish = () => {
    const text = line.replace(/\s+/g, ' ').trim()
    if (text !== '') lines.push(text)
    line = ''
  }
  for (const run of runs.map(readRun)) {
    if (run === null) continue
    if (lastY !== undefined && run.y !== undefined && Math.abs(run.y - lastY) > LINE_SHIFT) finish()
    line = joinRun(line, run.str)
    if (run.hasEOL) finish()
    if (run.y !== undefined) lastY = run.y
  }
  finish()
  return lines
}

const EDGE_LINES = 3
const FURNITURE_SHARE = 0.3
const MIN_FURNITURE_PAGES = 3

const furnitureKey = (line: string): string => line.replace(/\d+/g, '#').toLowerCase()
const isEdge = (index: number, length: number): boolean => index < EDGE_LINES || index >= length - EDGE_LINES

/** The lines (digits masked) found at the top or bottom of enough pages to be headers, footers or page numbers. */
function furnitureKeys(pages: readonly (readonly string[])[]): Set<string> {
  const counts = new Map<string, number>()
  for (const page of pages) {
    const keys = new Set(page.filter((_, i) => isEdge(i, page.length)).map(furnitureKey))
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const needed = Math.max(MIN_FURNITURE_PAGES, Math.ceil(pages.length * FURNITURE_SHARE))
  return new Set([...counts].filter(([, pagesWithIt]) => pagesWithIt >= needed).map(([key]) => key))
}

const ENDS_IN_SPLIT_WORD = /\p{L}-$/u
const STARTS_LOWER_CASE = /^\p{Ll}/u

/** A page's lines as text, a word split by a hyphen at a line end joined back. */
function joinLines(lines: readonly string[]): string {
  return lines.reduce(
    (text, line) => (text === '' ? line : ENDS_IN_SPLIT_WORD.test(text) && STARTS_LOWER_CASE.test(line) ? text + line : `${text}\n${line}`),
    '',
  )
}

/** The pages' lines as one text: furniture dropped, split words joined, pages separated by a blank line. */
export function cleanPdfText(pages: readonly (readonly string[])[]): string {
  const furniture = furnitureKeys(pages)
  return pages
    .map((page) => joinLines(page.filter((line, i) => !(isEdge(i, page.length) && furniture.has(furnitureKey(line))))))
    .filter((text) => text !== '')
    .join('\n\n')
}
