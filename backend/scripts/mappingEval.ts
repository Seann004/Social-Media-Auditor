/**
 * Scores the AI links between two guidelines against the marked sheet from mappingEvalSheet.ts.
 *
 * Run from backend/:  npx tsx scripts/mappingEval.ts scripts/mappingAnswers/<a>__<b>.csv
 * Uses the AI's own relation and confidence for each pair, whatever the admin decided later.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fetchGlobalItems, fetchMappingRows } from '../src/services/mappingService.js'
import { agreementOf, answersOf, orientPredictions, parseCsv, readSheet, reportOf, scoreLinks } from './mappingEvalScore.js'

async function main() {
  const sheetPath = process.argv[2]
  if (!sheetPath?.endsWith('.csv')) throw new Error('Usage: npx tsx scripts/mappingEval.ts <sheet.csv>')
  const itemsPath = sheetPath.replace(/\.csv$/, '.items-b.csv')

  const [, ...itemRows] = parseCsv(readFileSync(itemsPath, 'utf8'))
  const bCodeToId = new Map(itemRows.map((r) => [r[1].trim().toLowerCase(), r[0]]))
  const rows = readSheet(parseCsv(readFileSync(sheetPath, 'utf8')), bCodeToId)

  const agreement = agreementOf(rows, bCodeToId.size)
  const answers = answersOf(rows)

  const aIds = new Set(rows.map((r) => r.itemId.toLowerCase()))
  const bIds = new Set([...bCodeToId.values()].map((id) => id.toLowerCase()))
  const [mappings, items] = await Promise.all([fetchMappingRows(), fetchGlobalItems()])
  const aiRows = mappings
    .filter((m) => m.confidence !== null)
    .map((m) => ({ itemIdA: m.itemIdA, itemIdB: m.itemIdB, relation: m.aiRelation ?? m.relation, confidence: Number(m.confidence) }))
  const predictions = orientPredictions(aiRows, aIds, bIds)
  if (!predictions.length) console.warn('Warning: the AI has no links between these guidelines. Run the AI matching first.')

  const nameOf = (ids: Set<string>) => {
    const item = items.find((i) => ids.has(i.itemId.toLowerCase()))
    return item?.guidelineName ?? 'unknown'
  }
  const report = reportOf({ a: nameOf(aIds), b: nameOf(bIds) }, agreement, scoreLinks(predictions, answers))
  const resultPath = sheetPath.replace(/\.csv$/, '.result.md')
  writeFileSync(resultPath, report)
  console.log(report)
  console.log(`Saved to ${resultPath}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
