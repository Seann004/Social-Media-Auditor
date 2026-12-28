/**
 * Turns a PDF's text, as pdf.js gives it, into the text sent for checklist extraction. Each page keeps its lines;
 * page furniture is dropped: a line found among the first or last three lines of at least 30% of the pages (and at
 * least 3), compared with its digits masked, such as a running header with its page number or a bare page number.
 * A word split by a hyphen at a line end is joined back, keeping the hyphen ("risk-" + "based" gives "risk-based").
 * Pages are separated by a blank line.
 *
 * Footnotes leave the reading flow, so a passage that runs onto the next page reads without a break. Lines carry their
 * type size; the body size is the size with the most characters. On a page with body text, a footnote marker (a line
 * of one to three digits in smaller type) is dropped, and the run of smaller-type lines at the foot of the page moves
 * to a "Footnotes" section after all pages. Lines given as plain text have no size and are never moved.
 */

/** A line of a page and the type size of most of its characters (0 when unknown). */
export interface PdfLine {
  text: string
  size: number
}

interface Run {
  str: string
  hasEOL: boolean
  y: number | undefined
  size: number
}

const roundSize = (value: number): number => Math.round(Math.abs(value) * 10) / 10

/** A pdf.js text item, or null for anything else (marked-content entries, missing text). */
function readRun(raw: unknown): Run | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { str, hasEOL, transform, height } = raw as Record<string, unknown>
  if (typeof str !== 'string') return null
  const y = Array.isArray(transform) && typeof transform[5] === 'number' ? transform[5] : undefined
  const scale = Array.isArray(transform) && typeof transform[3] === 'number' ? transform[3] : typeof height === 'number' ? height : 0
  return { str, hasEOL: hasEOL === true, y, size: roundSize(scale) }
}

/** A change of height bigger than this starts a new line. */
const LINE_SHIFT = 2

const joinRun = (line: string, str: string): string =>
  line === '' || /\s$/.test(line) || /^\s/.test(str) ? line + str : `${line} ${str}`

/** The key with the largest count, or 0 when there is none. */
function largest(counts: ReadonlyMap<number, number>): number {
  return [...counts].reduce<[number, number]>((best, entry) => (entry[1] > best[1] ? entry : best), [0, 0])[0]
}

/** A page's text pieces as sized lines: a new line after an end-of-line mark or when the height on the page changes. */
export function sizedPageLines(runs: readonly unknown[]): PdfLine[] {
  const lines: PdfLine[] = []
  let line = ''
  let chars = new Map<number, number>()
  let lastY: number | undefined
  const finish = () => {
    const text = line.replace(/\s+/g, ' ').trim()
    if (text !== '') lines.push({ text, size: largest(chars) })
    line = ''
    chars = new Map()
  }
  for (const run of runs.map(readRun)) {
    if (run === null) continue
    if (lastY !== undefined && run.y !== undefined && Math.abs(run.y - lastY) > LINE_SHIFT) finish()
    line = joinRun(line, run.str)
    const visible = run.str.replace(/\s/g, '').length
    if (visible > 0) chars.set(run.size, (chars.get(run.size) ?? 0) + visible)
    if (run.hasEOL) finish()
    if (run.y !== undefined) lastY = run.y
  }
  finish()
  return lines
}

/** A page's text pieces as lines of text. */
export function pageLines(runs: readonly unknown[]): string[] {
  return sizedPageLines(runs).map((line) => line.text)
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

/** Smaller than the body size by more than this counts as small type. */
const SMALLER_BY = 0.5
const MARKER = /^\d{1,3}$/
const FOOTNOTES_HEADING = 'Footnotes'

const asLine = (line: string | PdfLine): PdfLine => (typeof line === 'string' ? { text: line, size: 0 } : line)

/** The size with the most characters in the document, or 0 when no line has a size. */
function bodySize(pages: readonly (readonly PdfLine[])[]): number {
  const counts = new Map<number, number>()
  for (const line of pages.flat()) if (line.size > 0) counts.set(line.size, (counts.get(line.size) ?? 0) + line.text.length)
  return largest(counts)
}

/** A page without its footnote markers and its footnote block, and the block's lines. */
function takeFootnotes(page: readonly PdfLine[], body: number): { lines: string[]; notes: string[] } {
  const isSmall = (line: PdfLine) => body > 0 && line.size > 0 && line.size < body - SMALLER_BY
  if (!page.some((line) => !isSmall(line))) return { lines: page.map((line) => line.text), notes: [] }
  let end = page.length
  while (end > 0 && isSmall(page[end - 1])) end -= 1
  const lines = page
    .slice(0, end)
    .filter((line) => !(isSmall(line) && MARKER.test(line.text)))
    .map((line) => line.text)
  return { lines, notes: page.slice(end).map((line) => line.text) }
}

/** The pages' lines as one text: furniture dropped, footnotes moved to the end, split words joined. */
export function cleanPdfText(pages: readonly (readonly (string | PdfLine)[])[]): string {
  const sizedPages = pages.map((page) => page.map(asLine))
  const furniture = furnitureKeys(sizedPages.map((page) => page.map((line) => line.text)))
  const bodies = sizedPages.map((page) => page.filter((line, i) => !(isEdge(i, page.length) && furniture.has(furnitureKey(line.text)))))
  const body = bodySize(bodies)
  const taken = bodies.map((page) => takeFootnotes(page, body))
  const text = taken
    .map((page) => joinLines(page.lines))
    .filter((pageText) => pageText !== '')
    .join('\n\n')
  const notes = taken.flatMap((page) => page.notes)
  return notes.length === 0 ? text : [text, [FOOTNOTES_HEADING, ...notes].join('\n')].filter((part) => part !== '').join('\n\n')
}
