/**
 * Makes the marking sheet for testing the AI links between two guidelines.
 *
 * Run from backend/:  npx tsx scripts/mappingEvalSheet.ts --a <guideline> --b <guideline> [--name <file name>] [--force]
 * A guideline can be given by id, name, short name or part of its name.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as db from '../src/services/dbService.js'
import { fetchGlobalItems } from '../src/services/mappingService.js'
import { sheetCodes, sheetRows, toCsv, type SheetItem } from './mappingEvalScore.js'

const ANSWERS_DIR = join(import.meta.dirname, 'mappingAnswers')

const args = process.argv.slice(2)
const arg = (name: string) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}

function pick(guidelines: db.DbGuideline[], query: string) {
  const q = query.trim().toLowerCase()
  const exact = guidelines.filter((g) => [g.guidelineId, g.guidelineName, g.shortName ?? ''].some((v) => v.toLowerCase() === q))
  const hits = exact.length ? exact : guidelines.filter((g) => g.guidelineName.toLowerCase().includes(q))
  if (hits.length === 1) return hits[0]
  const names = hits.map((g) => `  ${g.guidelineName} ${g.version ?? ''} (${g.guidelineId})`).join('\n')
  throw new Error(hits.length ? `"${query}" matches more than one guideline:\n${names}` : `No guideline matches "${query}"`)
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

async function main() {
  const [qa, qb] = [arg('--a'), arg('--b')]
  if (!qa || !qb) throw new Error('Usage: npx tsx scripts/mappingEvalSheet.ts --a <guideline> --b <guideline> [--name <file name>] [--force]')

  const [all, items] = await Promise.all([db.fetchGuidelines(), fetchGlobalItems()])
  const inLibrary = new Set(items.map((i) => i.guidelineId))
  const guidelines = all.filter((g) => inLibrary.has(g.guidelineId))
  const [a, b] = [pick(guidelines, qa), pick(guidelines, qb)]
  if (a.guidelineId === b.guidelineId) throw new Error('Pick two different guidelines')

  const of = (guidelineId: string): SheetItem[] => items
    .filter((i) => i.guidelineId === guidelineId)
    .map((i) => ({ itemId: i.itemId, itemCode: i.itemCode, category: i.category, text: i.itemDescription }))
  const [itemsA, itemsB] = [of(a.guidelineId), of(b.guidelineId)]
  if (!itemsA.length || !itemsB.length) throw new Error('One of the guidelines has no items')

  const base = arg('--name') ?? `${slug(a.shortName || a.guidelineName)}__${slug(b.shortName || b.guidelineName)}`
  const sheetPath = join(ANSWERS_DIR, `${base}.csv`)
  const itemsPath = join(ANSWERS_DIR, `${base}.items-b.csv`)
  if (existsSync(sheetPath) && !args.includes('--force')) {
    throw new Error(`${sheetPath} already exists and may hold marks. Give --force to replace it.`)
  }

  mkdirSync(ANSWERS_DIR, { recursive: true })
  writeFileSync(sheetPath, toCsv(sheetRows(itemsA, sheetCodes(itemsA, 'A'), true)))
  writeFileSync(itemsPath, toCsv(sheetRows(itemsB, sheetCodes(itemsB, 'B'), false)))

  console.log(`A: ${a.guidelineName} (${itemsA.length} items)`)
  console.log(`B: ${b.guidelineName} (${itemsB.length} items)`)
  console.log(`Sheet:    ${sheetPath}`)
  console.log(`B items:  ${itemsPath}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
