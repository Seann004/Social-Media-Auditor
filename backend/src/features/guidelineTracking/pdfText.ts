import { createRequire } from 'node:module'
import path from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { getDocument, Util, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Line, PdfText, Rect, Word } from './types.js'

/** The file cannot be used as a guideline document. The message is written for the admin. */
export class UnreadablePdfError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnreadablePdfError'
  }
}

export const MAX_PDF_PAGES = 1500

/** One run of text as pdf.js gives it. */
interface Run {
  str: string
  transform: number[]
  width: number
  hasEOL: boolean
}

interface PageSize {
  width: number
  height: number
}

/** A word while its line is being read; `end` is the x where its last piece stops, in points. */
interface Piece {
  text: string
  x: number
  end: number
}

interface RawLine {
  page: number
  pieces: readonly Piece[]
  baseline: number
  size: number
  pageSize: PageSize
}

// Rough Helvetica letter widths, in thousandths of the letter height. A run's real width is known; these only
// share it out between its letters, so that a word in the middle of a run is marked in the right place.
const NARROW = /[ijl.,;:'|!()[\]ftrI/\s-]/
const WIDE = /[mwMW@%]/
const letterWeight = (ch: string): number => (NARROW.test(ch) ? 300 : WIDE.test(ch) ? 860 : /[A-Z]/.test(ch) ? 690 : 545)
const weightOf = (text: string): number => [...text].reduce((sum, ch) => sum + letterWeight(ch), 0)

/** Text printed at an angle, such as a stamp up the margin, is not part of the document's sentences. */
const isLevel = (t: readonly number[]): boolean => Math.abs(t[1]) < 0.02 * Math.abs(t[0]) && t[0] > 0

const SPACE_GAP = 0.2
const SAME_LINE = 0.5

export function wordKey(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\u00ad/g, '')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/(?<=\p{L})-(?=\p{L})/gu, '')
}

/** A run placed on the page as it is seen, in points from the top left corner. */
interface PlacedRun {
  str: string
  x: number
  width: number
  size: number
  baseline: number
}

/** The words of a run, each with its share of the run's width. */
function piecesOf(run: PlacedRun): Piece[] {
  const total = weightOf(run.str) || 1
  return [...run.str.matchAll(/\S+/g)].map((m) => {
    const from = run.x + (run.width * weightOf(run.str.slice(0, m.index))) / total
    return { text: m[0], x: from, end: from + (run.width * weightOf(m[0])) / total }
  })
}

const FOOTNOTE_MARK_SIZE = 0.78

/** The raised number that points to a footnote. Numbers shift whenever a footnote is added, with no change to the rule. */
const isFootnoteMark = (run: PlacedRun, lineSize: number): boolean => run.size < FOOTNOTE_MARK_SIZE * lineSize && /^[\s\d,*†‡]+$/.test(run.str)

/** Joins the runs of a line into words. A run that starts where the last one stopped goes on with the same word. */
function wordsOfRuns(runs: readonly PlacedRun[], size: number): Piece[] {
  return runs.reduce<Piece[]>((pieces, run) => {
    const [first, ...rest] = piecesOf(run)
    const last = pieces.at(-1)
    const joins = last && !/^\s/.test(run.str) && first.x - last.end < SPACE_GAP * size && first.x >= last.x
    return joins ? [...pieces.slice(0, -1), { text: last.text + first.text, x: last.x, end: first.end }, ...rest] : [...pieces, first, ...rest]
  }, [])
}

function lineOf(runs: readonly PlacedRun[], page: number, pageSize: PageSize): RawLine {
  const largest = runs.reduce((a, b) => (b.size > a.size ? b : a))
  const kept = runs.filter((r) => !isFootnoteMark(r, largest.size))
  return { page, pieces: wordsOfRuns(kept, largest.size), baseline: largest.baseline, size: largest.size, pageSize }
}

function linesOfPage(runs: readonly Run[], page: number, viewport: { width: number; height: number; transform: number[] }): RawLine[] {
  const lines: PlacedRun[][] = []
  let open: PlacedRun[] = []
  // pdf.js puts the space between two words of a line in a run of its own.
  let spaced = false
  const close = () => {
    if (open.length > 0) lines.push(open)
    open = []
    spaced = false
  }
  for (const run of runs) {
    const t = Util.transform(viewport.transform, run.transform) as number[]
    if (run.str.trim() === '') {
      spaced = true
    } else if (isLevel(t)) {
      const size = Math.hypot(t[2], t[3])
      const last = open.at(-1)
      if (last && Math.abs(last.baseline - t[5]) > SAME_LINE * Math.max(size, last.size)) close()
      open = [...open, { str: spaced ? ` ${run.str}` : run.str, x: t[4], width: run.width, size, baseline: t[5] }]
      spaced = false
    }
    if (run.hasEOL) close()
  }
  close()
  return lines.map((l) => lineOf(l, page, { width: viewport.width, height: viewport.height }))
}

const textOf = (line: RawLine): string => line.pieces.map((p) => p.text).join(' ')

const MARGIN_ZONE = 0.08
const PAGE_NUMBER = /^(?:page\s*)?[-–—|\s]*(?:\d{1,4}|[ivxlc]{1,7})(?:\s*(?:of|\/)\s*\d{1,4})?[-–—|\s]*$/i

/** The lines printed in the margin of page after page: running headers, footers, version stamps and page numbers. */
function withoutMargins(lines: readonly RawLine[], pageCount: number): RawLine[] {
  const place = (l: RawLine) => (l.baseline - 0.3 * l.size) / l.pageSize.height
  const inMargin = (l: RawLine) => place(l) < MARGIN_ZONE || place(l) > 1 - MARGIN_ZONE
  const keyOf = (l: RawLine) => `${Math.round(place(l) * 100)}|${textOf(l).replace(/\d+/g, '#')}`
  const pagesWith = new Map<string, Set<number>>()
  for (const line of lines.filter(inMargin)) {
    const key = keyOf(line)
    pagesWith.set(key, new Set([...(pagesWith.get(key) ?? []), line.page]))
  }
  const enough = pageCount <= 4 ? 2 : 3
  return lines.filter((l) => {
    if (!inMargin(l)) return true
    return !PAGE_NUMBER.test(textOf(l)) && (pagesWith.get(keyOf(l))?.size ?? 0) < enough
  })
}

const LEADERS = /(?:\.\s?){4,}\s*(?:\d{1,4}|[ivxlc]{1,7})?$/i

/** A contents line without its dots and page number, which change whenever anything before them does. */
function withoutPageNumber(line: RawLine): RawLine {
  if (!LEADERS.test(textOf(line))) return line
  const at = line.pieces.findIndex((p, i) => /\.{3,}/.test(p.text) || (p.text === '.' && line.pieces[i + 1]?.text === '.'))
  if (at < 0) return line
  const title = line.pieces[at].text.replace(/\.{3,}.*$/, '')
  const kept = line.pieces.slice(0, at)
  return { ...line, pieces: title === '' || title === '.' ? kept : [...kept, { ...line.pieces[at], text: title }] }
}

/** Finer than a pixel at any zoom, and short to send. */
export const rounded = (n: number): number => Math.round(n * 1e4) / 1e4

function rectOf(piece: Piece, line: RawLine): Rect {
  const { width, height } = line.pageSize
  return {
    page: line.page,
    x: rounded(piece.x / width),
    y: rounded((line.baseline - 0.86 * line.size) / height),
    w: rounded((piece.end - piece.x) / width),
    h: rounded((1.12 * line.size) / height),
  }
}

function finished(line: RawLine): Line {
  const words = line.pieces.map((p): Word => ({ text: p.text, key: wordKey(p.text), rects: [rectOf(p, line)] }))
  const { y, h } = words[0].rects[0]
  return { page: line.page, words, size: line.size / line.pageSize.height, top: y, bottom: y + h }
}

const BROKEN_WORD = /^\p{L}[\p{L}-]*[-\u00ad\u2010]$/u

/** Puts a word that was broken at the end of a line back together, on the line where it starts. */
function joinBrokenWords(lines: readonly Line[]): Line[] {
  const out: Line[] = []
  for (const line of lines) {
    const prev = out.at(-1)
    const end = prev?.words.at(-1)
    const start = line.words[0]
    if (!prev || !end || !BROKEN_WORD.test(end.text) || !/^\p{Ll}/u.test(start.text)) {
      out.push(line)
      continue
    }
    const text = end.text.slice(0, -1) + start.text
    out[out.length - 1] = { ...prev, words: [...prev.words.slice(0, -1), { text, key: wordKey(text), rects: [...end.rects, ...start.rects] }] }
    if (line.words.length > 1) out.push({ ...line, words: line.words.slice(1) })
  }
  return out
}

export function looksLikePdf(bytes: Uint8Array): boolean {
  // The header may follow a few stray bytes; readers accept it within the first 1024.
  return Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')
}

/** Character tables and fonts that a PDF may name instead of bringing them along, as many Chinese and Japanese ones do. */
const PDFJS_FOLDER = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const CHARACTER_TABLES = { cMapUrl: `${PDFJS_FOLDER}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS_FOLDER}/standard_fonts/` }

async function open(bytes: Uint8Array) {
  // pdf.js takes over the buffer it is given, so it gets a copy.
  const task = getDocument({ ...CHARACTER_TABLES, data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true, verbosity: VerbosityLevel.ERRORS })
  try {
    return { task, doc: await task.promise }
  } catch (err) {
    await task.destroy().catch(() => undefined)
    const locked = err instanceof Error && err.name === 'PasswordException'
    throw new UnreadablePdfError(locked ? 'This PDF is locked with a password.' : 'This PDF is damaged and cannot be opened.')
  }
}

/**
 * The text of a PDF with the place of every word. Left out: running headers and footers, page numbers and text
 * printed at an angle, because they change with the layout and not with the rules.
 */
export async function readPdf(bytes: Uint8Array): Promise<PdfText> {
  if (!looksLikePdf(bytes)) throw new UnreadablePdfError('This file is not a PDF.')
  const { task, doc } = await open(bytes)
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new UnreadablePdfError(`This PDF has more than ${MAX_PDF_PAGES} pages.`)
    const raw: RawLine[] = []
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n)
      const viewport = page.getViewport({ scale: 1 })
      const { items } = await page.getTextContent()
      raw.push(...linesOfPage(items.filter((i) => 'str' in i) as unknown as Run[], n, viewport))
      page.cleanup()
      // A long document takes seconds: the server answers others between its pages.
      await nextTurn()
    }
    const kept = withoutMargins(raw, doc.numPages).map(withoutPageNumber).filter((l) => l.pieces.length > 0)
    if (kept.length === 0) throw new UnreadablePdfError('This PDF has no readable text. It may be a scan.')
    return { pageCount: doc.numPages, lines: joinBrokenWords(kept.map(finished)) }
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

/** The text as a person reads it, one printed line per line. */
export function readableText(doc: PdfText): string {
  return doc.lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n')
}

/** The document's words alone, to tell whether two files say the same thing. */
export function plainText(doc: PdfText): string {
  return doc.lines.flatMap((l) => l.words.map((w) => w.key)).join(' ')
}
