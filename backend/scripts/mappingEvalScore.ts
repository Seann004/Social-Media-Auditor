import { levelOf, type ConfidenceLevel } from '../src/services/confidenceLevel.js'
import type { MappingRelation } from '../src/services/mappingService.js'

export const MARKERS = ['sean', 'dennis'] as const
export type Marker = (typeof MARKERS)[number]

export const SHEET_HEADER = ['id', 'code', 'category', 'text', ...MARKERS, 'agreed', 'notes']
export const ITEMS_HEADER = ['id', 'code', 'category', 'text']

export interface SheetItem {
  itemId: string
  itemCode: string | null
  category: string
  text: string
}

export type Links = Map<string, MappingRelation>

export interface Prediction {
  itemIdA: string
  itemIdB: string
  relation: MappingRelation
  confidence: number | null
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  const quote = (c: string) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)
  return '\uFEFF' + rows.map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n'
}

// Item codes when every item has its own, otherwise B1, B2, ...
export function sheetCodes(items: readonly SheetItem[], prefix: string): string[] {
  const codes = items.map((i) => (i.itemCode ?? '').trim())
  const usable = codes.every((c) => c !== '' && !c.includes(',') && !c.endsWith('~')) && new Set(codes.map((c) => c.toLowerCase())).size === codes.length
  return usable ? codes : items.map((_, n) => `${prefix}${n + 1}`)
}

export function sheetRows(items: readonly SheetItem[], codes: readonly string[], withMarks: boolean): string[][] {
  const header = withMarks ? SHEET_HEADER : ITEMS_HEADER
  const blanks = withMarks ? SHEET_HEADER.slice(ITEMS_HEADER.length).map(() => '') : []
  return [header, ...items.map((item, n) => [item.itemId, codes[n], item.category, item.text, ...blanks])]
}

/**
 * A cell such as "B15 (same), B27 (partly)". "B15~" also means partly, and a bare code means same.
 * Empty means not marked yet; "none" or "-" means no match.
 */
export function parseCell(cell: string, codeToId: ReadonlyMap<string, string>): Links | null {
  const value = cell.trim()
  if (value === '') return null
  const links: Links = new Map()
  if (value === '-' || value.toLowerCase() === 'none') return links
  for (const raw of value.split(/[,;]/)) {
    const part = raw.trim()
    if (part === '') continue
    const m = /^(.*?)\s*(~|\(?\s*(partly|same)\s*\)?)?$/i.exec(part)!
    const partial = m[2] === '~' || m[3]?.toLowerCase() === 'partly'
    const id = codeToId.get(m[1].trim().toLowerCase())
    if (!id) throw new Error(`Unknown code "${part}"`)
    links.set(id, partial ? 'partial' : 'equivalent')
  }
  return links
}

export interface MarkedRow {
  itemId: string
  code: string
  marks: Record<Marker, Links | null>
  agreed: Links | null
}

export function readSheet(rows: readonly string[][], bCodeToId: ReadonlyMap<string, string>): MarkedRow[] {
  const [header, ...body] = rows
  const col = (name: string) => {
    const at = header.findIndex((h) => h.trim().toLowerCase() === name)
    if (at < 0) throw new Error(`The sheet has no "${name}" column`)
    return at
  }
  const idCol = col('id')
  const codeCol = col('code')
  const agreedCol = col('agreed')
  const markerCols = MARKERS.map(col)
  const problems: string[] = []

  const marked = body.map((r) => {
    const code = r[codeCol] ?? ''
    const cell = (at: number) => {
      try {
        return parseCell(r[at] ?? '', bCodeToId)
      } catch (err) {
        problems.push(`${code}: ${(err as Error).message}`)
        return null
      }
    }
    const marks = Object.fromEntries(MARKERS.map((m, n) => [m, cell(markerCols[n])])) as Record<Marker, Links | null>
    return { itemId: r[idCol], code, marks, agreed: cell(agreedCol) }
  })
  if (problems.length) throw new Error(`Fix these cells first:\n  ${problems.join('\n  ')}`)
  return marked
}

const sameLinks = (a: Links, b: Links) => a.size === b.size && [...a].every(([id, rel]) => b.get(id) === rel)

/** The final answer: "agreed" when filled in, or the markers' answer when both wrote the same. */
export function answersOf(rows: readonly MarkedRow[]): Map<string, Links> {
  const problems: string[] = []
  const answers = new Map<string, Links>()
  for (const row of rows) {
    const [first, second] = MARKERS.map((m) => row.marks[m])
    if (row.agreed) answers.set(row.itemId, row.agreed)
    else if (first && second && sameLinks(first, second)) answers.set(row.itemId, first)
    else if (!first || !second) problems.push(`${row.code}: not marked by ${MARKERS.filter((m) => !row.marks[m]).join(' and ')}`)
    else problems.push(`${row.code}: markers differ, fill in "agreed"`)
  }
  if (problems.length) throw new Error(`The sheet is not finished:\n  ${problems.join('\n  ')}`)
  return answers
}

export interface Agreement {
  rows: number
  pairs: number
  links: Record<Marker, number>
  both: number
  positive: number
  kappa: number
  sameRelation: number
}

/** How far the two markers agree, on the rows both have marked. */
export function agreementOf(rows: readonly MarkedRow[], bCount: number): Agreement {
  const done = rows.filter((r) => MARKERS.every((m) => r.marks[m]))
  const [x, y] = MARKERS
  let both = 0
  let sameRelation = 0
  const links = { [x]: 0, [y]: 0 } as Record<Marker, number>
  for (const row of done) {
    const a = row.marks[x]!
    const b = row.marks[y]!
    links[x] += a.size
    links[y] += b.size
    for (const [id, rel] of a) {
      if (!b.has(id)) continue
      both++
      if (b.get(id) === rel) sameRelation++
    }
  }
  const pairs = done.length * bCount
  const neither = pairs - links[x] - links[y] + both
  const observed = pairs ? (both + neither) / pairs : 0
  const px = pairs ? links[x] / pairs : 0
  const py = pairs ? links[y] / pairs : 0
  const chance = px * py + (1 - px) * (1 - py)
  return {
    rows: done.length,
    pairs,
    links,
    both,
    positive: links[x] + links[y] ? (2 * both) / (links[x] + links[y]) : 1,
    kappa: chance === 1 ? 1 : (observed - chance) / (1 - chance),
    sameRelation,
  }
}

export interface LevelScore {
  level: ConfidenceLevel
  suggested: number
  correct: number
}

export interface EvalScore {
  answerLinks: number
  suggested: number
  correct: number
  precision: number
  recall: number
  f1: number
  rightRelation: number
  levels: LevelScore[]
  found: Record<MappingRelation, { total: number; found: number }>
}

const pairKey = (a: string, b: string) => `${a.toLowerCase()}|${b.toLowerCase()}`

/** Turns stored pairs into A-to-B predictions, dropping any pair not between the two guidelines. */
export function orientPredictions(rows: readonly Prediction[], aIds: ReadonlySet<string>, bIds: ReadonlySet<string>): Prediction[] {
  const inA = (id: string) => aIds.has(id.toLowerCase())
  const inB = (id: string) => bIds.has(id.toLowerCase())
  return rows.flatMap((r) => {
    if (inA(r.itemIdA) && inB(r.itemIdB)) return [r]
    if (inA(r.itemIdB) && inB(r.itemIdA)) return [{ ...r, itemIdA: r.itemIdB, itemIdB: r.itemIdA }]
    return []
  })
}

export function scoreLinks(predictions: readonly Prediction[], answers: ReadonlyMap<string, Links>): EvalScore {
  const truth = new Map<string, MappingRelation>()
  for (const [a, links] of answers) for (const [b, rel] of links) truth.set(pairKey(a, b), rel)

  const levels: LevelScore[] = (['high', 'medium', 'low'] as const).map((level) => ({ level, suggested: 0, correct: 0 }))
  const found = { equivalent: { total: 0, found: 0 }, partial: { total: 0, found: 0 } }
  for (const rel of truth.values()) found[rel].total++

  let correct = 0
  let rightRelation = 0
  for (const p of predictions) {
    const band = levels.find((l) => l.level === levelOf(p.confidence))!
    band.suggested++
    const rel = truth.get(pairKey(p.itemIdA, p.itemIdB))
    if (!rel) continue
    correct++
    band.correct++
    found[rel].found++
    if (rel === p.relation) rightRelation++
  }

  const precision = predictions.length ? correct / predictions.length : 0
  const recall = truth.size ? correct / truth.size : 0
  return {
    answerLinks: truth.size,
    suggested: predictions.length,
    correct,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    rightRelation,
    levels,
    found,
  }
}

const pct = (n: number) => `${Math.round(n * 100)}%`
const share = (part: number, whole: number) => (whole ? `${part}/${whole} (${pct(part / whole)})` : '0/0')

export function reportOf(names: { a: string; b: string }, agreement: Agreement, score: EvalScore): string {
  const [x, y] = MARKERS
  const lines = [
    `# AI links: ${names.a} vs ${names.b}`,
    '',
    '## Agreement between markers',
    '',
    `- Rows marked by both: ${agreement.rows} (${agreement.pairs} possible pairs)`,
    `- Links found: ${x} ${agreement.links[x]}, ${y} ${agreement.links[y]}, both ${agreement.both}`,
    `- Positive agreement: ${pct(agreement.positive)}`,
    `- Cohen's kappa: ${agreement.kappa.toFixed(2)}`,
    `- Same relation on shared links: ${share(agreement.sameRelation, agreement.both)}`,
    '',
    '## AI against the agreed answers',
    '',
    `- Correct links: ${score.answerLinks}`,
    `- AI suggested: ${score.suggested}, of which correct: ${score.correct}`,
    `- Precision: ${pct(score.precision)}`,
    `- Recall: ${pct(score.recall)}`,
    `- F1: ${pct(score.f1)}`,
    `- Right relation on correct links: ${share(score.rightRelation, score.correct)}`,
    '',
    '| Confidence | Suggested | Correct | Precision |',
    '| --- | --- | --- | --- |',
    ...score.levels.map((l) => `| ${l.level[0].toUpperCase()}${l.level.slice(1)} | ${l.suggested} | ${l.correct} | ${l.suggested ? pct(l.correct / l.suggested) : '-'} |`),
    '',
    '| Correct relation | Correct links | Found by AI |',
    '| --- | --- | --- |',
    `| Same requirement | ${score.found.equivalent.total} | ${share(score.found.equivalent.found, score.found.equivalent.total)} |`,
    `| Partly overlaps | ${score.found.partial.total} | ${share(score.found.partial.found, score.found.partial.total)} |`,
    '',
  ]
  return lines.join('\n')
}
