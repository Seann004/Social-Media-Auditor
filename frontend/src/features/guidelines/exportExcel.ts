/**
 * Export a guideline as an .xlsx file in the importer's own Row Type template, so a file can be
 * exported, edited in Excel and imported again (Generator → Excel Checklist).
 */
import * as XLSX from 'xlsx'
import type { ChecklistItem, Guideline } from '../../types'

export const EXPORT_COLUMNS = [
  'Bil', 'Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Answer Options',
  'Findings', 'Score', 'Notes (optional)', 'Clause Reference', 'Verbatim Clause Text', 'Severity',
] as const

const COLUMN_WIDTHS = [5, 12, 10, 28, 60, 50, 24, 12, 8, 16, 16, 60, 10]
const TRACE_JOIN = ' -> '
const CATEGORY_JOIN = ' > '
const FORBIDDEN_IN_FILE_NAMES = /[\\/:*?"<>|]/g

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

function itemRow(item: ChecklistItem, trace: Trace | null): string[] {
  const name = item.itemName ?? (trace && trace.last !== item.text ? trace.last : '')
  const quote = trace ? trace.quote : item.verbatimClauseText ?? ''
  return [
    'ITEM', item.itemCode ?? '', name, item.text, item.helpText ?? '', item.answerOptions ?? '',
    '', '', '', item.reference ?? '', quote, item.severity,
  ]
}

const levelRow = (type: string, id: string, name: string): string[] => [type, id, name, '', '', '', '', '', '', '', '', '']

function writeLevel(node: Node, id: string, depth: number, type: 'SECTION' | 'SUBSECTION', name: string, out: string[][]): void {
  out.push(levelRow(type, id, name))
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

/** The sheet's rows: the guideline's name, the column titles, then SECTION/SUBSECTION/GROUP/ITEM rows. */
export function buildExportRows(guideline: Guideline, items: ChecklistItem[]): string[][] {
  const body: string[][] = []
  let counter = 0
  for (const section of buildTree(items).values()) {
    counter += 1
    const id = idFromCodes(section, 1) ?? String(counter)
    const fullName = allItems(section).map(readTrace).find((t) => t !== null)?.section ?? section.name
    writeLevel(section, id, 0, 'SECTION', fullName, body)
  }
  const numbered = body.map((row, idx) => [String(idx + 1), ...row])
  return [[guideline.name], [...EXPORT_COLUMNS], ...numbered]
}

/** "<short name> v<version>.xlsx", with characters Windows refuses in file names replaced. */
export function exportFileName(guideline: Guideline): string {
  const base = guideline.shortName.trim() || guideline.name
  const version = guideline.version.split(' (')[0].trim()
  return `${base} v${version}.xlsx`.replace(FORBIDDEN_IN_FILE_NAMES, '-')
}

/** Builds the sheet and has the browser download it. */
export function exportGuidelineToExcel(guideline: Guideline, items: ChecklistItem[]): void {
  const sheet = XLSX.utils.aoa_to_sheet(buildExportRows(guideline, items))
  sheet['!cols'] = COLUMN_WIDTHS.map((wch) => ({ wch }))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Checklist')
  XLSX.writeFile(book, exportFileName(guideline))
}
