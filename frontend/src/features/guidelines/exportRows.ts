/**
 * Lays out a guideline as the rows of the checklist template the team's Excel files use
 * (EDPB / eSafety): title, audit details, source, column titles, column guide, then
 * SECTION / SUBSECTION / GROUP / ITEM rows and a compliance summary. Values only; the
 * styling is applied in exportWorkbook.
 */
import type { ChecklistItem, Guideline } from '../../types'

export const EXPORT_COLUMNS = [
  'Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Answer Options',
  'Findings', 'Score', 'Notes', 'Clause Reference', 'Verbatim Clause Text', 'Severity',
] as const

export const COLUMN_COUNT = EXPORT_COLUMNS.length
/** 1-based row where the SECTION / ITEM rows start (after the six header rows). */
export const FIRST_BODY_ROW = 7
/**
 * Options for an item that has none saved. Best answer first: the template's Score formula counts
 * the first option 1, the middle 0.5 and the last 0, so Partially scores 0.5 and No scores 0.
 */
export const DEFAULT_OPTIONS = 'Yes | Partially | No'

export type SummaryKey = 'total' | 'compliant' | 'partial' | 'non' | 'score' | 'max' | 'rate'
export const SUMMARY_LABELS: readonly { key: SummaryKey; label: string }[] = [
  { key: 'total', label: 'Total Auditable Items' },
  { key: 'compliant', label: 'Compliant  (Yes = 1 point)' },
  { key: 'partial', label: 'Partially Compliant  (Partially = 0.5)' },
  { key: 'non', label: 'Non-Compliant  (No = 0 points)' },
  { key: 'score', label: 'Total Score Achieved' },
  { key: 'max', label: 'Maximum Possible Score' },
  { key: 'rate', label: 'Compliance Rate' },
]

export type RowKind =
  | 'title' | 'audit' | 'auditInput' | 'spacer' | 'columns' | 'guide'
  | 'SECTION' | 'SUBSECTION' | 'GROUP' | 'ITEM'
  | 'blank' | 'summaryTitle' | 'summary'

export interface SheetRow {
  kind: RowKind
  cells: string[]
  /** An ITEM row's full answer list for its dropdown, N/A included. */
  options?: string[]
}

export interface SheetLayout {
  rows: SheetRow[]
  /** 1-based sheet row of each item, in item order. */
  itemRows: number[]
  /** Each item's answer options split into separate values, in item order (OptionLists row N). */
  options: string[][]
}

const COL = {
  clause: EXPORT_COLUMNS.indexOf('Clause Reference'),
  verbatim: EXPORT_COLUMNS.indexOf('Verbatim Clause Text'),
}
const GUIDE_ROW = [
  '', 'Unique ID.', 'Short label.', 'Audit question.', 'Guidance for auditor.', 'Answer of question',
  'AUDITOR FILLS THIS', '', 'Optional evidence\n/ observations', 'Exact clause ref.\nfrom source',
  'Word-for-word text of that clause. Verify mapping accuracy.', 'critical / major / minor',
]
const AUDIT_LABELS: Record<number, string> = {
  0: 'Platform / Service Audited:',
  2: 'Auditor Name:',
  4: 'Audit Date (DD/MM/YYYY):',
  6: 'Audit Reference No.:',
}
const TRACE_JOIN = ' -> '
const CATEGORY_JOIN = ' > '

/** What the importer saved in front of a quote: "Section -> Sub -> Group -> Item" on the first line. */
interface Trace {
  section: string
  group: string
  last: string
  quote: string
}

/** One level of the category tree: its own items, then the levels inside it, in first-seen order. */
interface Node {
  name: string
  items: ChecklistItem[]
  children: Map<string, Node>
}

const newNode = (name: string): Node => ({ name, items: [], children: new Map() })

const emptyRow = (): string[] => Array<string>(COLUMN_COUNT).fill('')

const row = (kind: RowKind, fill: Record<number, string> = {}): SheetRow => {
  const cells = emptyRow()
  for (const [col, value] of Object.entries(fill)) cells[Number(col)] = value
  return { kind, cells }
}

/**
 * Splits "Yes | No | Partially" into its values, trimmed, without empty parts. Options written
 * with "/" instead (as some imported sheets do) are split on "/", keeping "N/A" whole.
 */
export function splitOptions(text: string): string[] {
  const parts = text.includes('|') ? text.split('|') : text.replace(/N\s*\/\s*A/gi, 'N\u0000A').split('/')
  return parts.map((o) => o.replace('\u0000', '/').trim()).filter(Boolean)
}

const NOT_APPLICABLE = /^n\s*\/\s*a$/i
const EVIDENCE_NOTES: Record<string, string> = {
  documents: 'Evidence: needs company documents',
  product: 'Evidence: on the product',
}

/** Every answer the item's Findings dropdown offers: its saved options, or the standard set when it has none. */
export function dropdownOptions(item: ChecklistItem): string[] {
  const values = splitOptions(item.answerOptions ?? '')
  return values.length > 0 ? values : splitOptions(DEFAULT_OPTIONS)
}

/**
 * The item's answer options as written in the "|" form the Score formula counts. N/A is left out, so it
 * never takes a score place (picking N/A scores "N/A"), unless it is the only option.
 */
export function answerOptions(item: ChecklistItem): string {
  const values = dropdownOptions(item)
  const scored = values.filter((value) => !NOT_APPLICABLE.test(value))
  return (scored.length > 0 ? scored : values).join(' | ')
}

function readTrace(item: ChecklistItem): Trace | null {
  const saved = item.verbatimClauseText ?? ''
  const [first, ...rest] = saved.split('\n')
  if (!first.includes(TRACE_JOIN)) return null
  const parts = first.split(TRACE_JOIN).map((p) => p.trim())
  const subsections = item.category.split(CATEGORY_JOIN).length - 1
  // [section, ...subsections, group?, last]: a part left between the subsections and the last one is the group.
  const hasGroup = parts.length === subsections + 3
  return {
    section: parts[0],
    group: hasGroup ? parts[parts.length - 2] : '',
    last: parts[parts.length - 1],
    quote: rest.join('\n').trim(),
  }
}

function buildTree(items: ChecklistItem[]): Map<string, Node> {
  const sections = new Map<string, Node>()
  for (const item of items) {
    const [top, ...subs] = item.category.split(CATEGORY_JOIN).map((p) => p.trim())
    let node = sections.get(top) ?? newNode(top)
    sections.set(top, node)
    for (const sub of subs) {
      const child = node.children.get(sub) ?? newNode(sub)
      node.children.set(sub, child)
      node = child
    }
    node.items.push(item)
  }
  return sections
}

function allItems(node: Node): ChecklistItem[] {
  return [...node.items, ...[...node.children.values()].flatMap(allItems)]
}

/** The first `depth` parts of the first item number below this level that is deep enough, if any. */
function idFromCodes(node: Node, depth: number): string | null {
  for (const item of allItems(node)) {
    const parts = (item.itemCode ?? '').split('.').filter(Boolean)
    if (parts.length > depth) return parts.slice(0, depth).join('.')
  }
  return null
}

function itemRow(item: ChecklistItem, trace: Trace | null): SheetRow {
  const name = item.itemName ?? (trace && trace.last !== item.text ? trace.last : '')
  const quote = trace ? trace.quote : item.verbatimClauseText ?? ''
  return {
    kind: 'ITEM',
    cells: [
      'ITEM', item.itemCode ?? '', name, item.text, item.helpText ?? '', answerOptions(item),
      '', '', EVIDENCE_NOTES[item.evidenceSource ?? ''] ?? '', item.reference ?? '', quote, item.severity,
    ],
    options: dropdownOptions(item),
  }
}

/** A SECTION / SUBSECTION / GROUP row; numbered levels repeat their id and name in the traceability columns. */
function levelRow(kind: 'SECTION' | 'SUBSECTION' | 'GROUP', id: string, name: string): SheetRow {
  const fill: Record<number, string> = { 0: kind, 1: id, 2: name }
  if (kind !== 'GROUP') Object.assign(fill, { [COL.clause]: id, [COL.verbatim]: name })
  return row(kind, fill)
}

function writeLevel(node: Node, id: string, depth: number, kind: 'SECTION' | 'SUBSECTION', name: string, out: SheetRow[]): void {
  out.push(levelRow(kind, id, name))
  let group = ''
  for (const item of node.items) {
    const trace = readTrace(item)
    if (trace?.group && trace.group !== group) {
      group = trace.group
      out.push(levelRow('GROUP', '', group))
    }
    out.push(itemRow(item, trace))
  }
  let counter = 0
  for (const child of node.children.values()) {
    counter += 1
    const childId = idFromCodes(child, depth + 2) ?? `${id}.${counter}`
    writeLevel(child, childId, depth + 1, 'SUBSECTION', child.name, out)
  }
}

function sourceLine(guideline: Guideline): string {
  const url = /^https?:\/\//i.test(guideline.source.trim()) ? ` | ${guideline.source.trim()}` : ''
  return `Source: ${guideline.name}${url}`
}

function headerRows(guideline: Guideline): SheetRow[] {
  const titles = [...EXPORT_COLUMNS] as string[]
  titles[COL.clause] = 'Clause\nReference'
  titles[COL.verbatim] = `Verbatim Clause Text\n(${guideline.name})`
  return [
    row('title', { 0: `${guideline.name.toUpperCase()}  |  AUDIT CHECKLIST`, [COL.clause]: 'TRACEABILITY MAPPING' }),
    row('audit', AUDIT_LABELS),
    row('auditInput', { [COL.clause]: sourceLine(guideline) }),
    row('spacer'),
    { kind: 'columns', cells: titles },
    { kind: 'guide', cells: [...GUIDE_ROW] },
  ]
}

function summaryRows(): SheetRow[] {
  return [
    row('blank'),
    row('summaryTitle', { 0: 'COMPLIANCE SUMMARY' }),
    ...SUMMARY_LABELS.map((s) => row('summary', { 0: s.label })),
  ]
}

function bodyRows(items: ChecklistItem[]): SheetRow[] {
  const out: SheetRow[] = []
  let counter = 0
  for (const section of buildTree(items).values()) {
    counter += 1
    const id = idFromCodes(section, 1) ?? String(counter)
    const fullName = allItems(section).map(readTrace).find((t) => t !== null)?.section ?? section.name
    writeLevel(section, id, 0, 'SECTION', fullName, out)
  }
  return out
}

/** Every row of the template sheet for this guideline, plus where the items sit and their options. */
export function buildSheetLayout(guideline: Guideline, items: ChecklistItem[]): SheetLayout {
  const rows = [...headerRows(guideline), ...bodyRows(items), ...summaryRows()]
  const itemRows = rows.flatMap((r, i) => (r.kind === 'ITEM' ? [i + 1] : []))
  const options = itemRows.map((r) => rows[r - 1].options ?? [])
  return { rows, itemRows, options }
}
