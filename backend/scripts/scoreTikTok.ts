/**
 * Scores the app check on the real TikTok project against answers the auditor already knows (accuracy, part 4b).
 *
 * Run from backend/:  npx tsx scripts/scoreTikTok.ts --project <projectId> [--answers <file>] [--yes]
 *   --answers  the expected answers, a list of {"itemId": "...", "expected": "yes" | "no"} (default scripts/tiktokKnownAnswers.json)
 *   --yes      start the paid run. Without it, the script only says how many items it would check and the most tokens it could use.
 *
 * With --yes it runs the app audit on those items only (as runAppAudit.ts does), then prints right / wrong / no answer per item and the score.
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { getSupabaseAdmin } from '../src/config/supabaseAdmin.js'
import { createSupabaseRepository } from '../src/features/evidence/supabaseRepository.js'
import { runAppAuditOn } from './runAppAudit.js'
import { goAheadGiven, parseExpected, planMessage, scoreAnswers } from './tiktokScore.js'

const args = process.argv.slice(2)
const flag = (name: string): string | null => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? (args[at + 1] ?? '') : null
}

async function main(): Promise<void> {
  const projectId = flag('project')
  if (!projectId) throw new Error('Give the project with --project <projectId>.')
  const expected = parseExpected(readFileSync(flag('answers') || new URL('./tiktokKnownAnswers.json', import.meta.url), 'utf8'))
  console.log(planMessage(expected.length))
  if (!goAheadGiven(args)) return

  const { runId } = await runAppAuditOn(projectId, expected.map((e) => e.itemId))
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set.')
  const suggestions = await createSupabaseRepository(admin).listSuggestions(runId)
  const table = scoreAnswers(expected, suggestions.filter((s) => s.originSuggestionId === null))
  console.log('\nKnown-answer score')
  for (const row of table.rows) console.log(`  ${row.verdict.padEnd(9)}  ${row.itemId}  expected ${row.expected}, got ${row.got ?? 'no answer'}`)
  const { right, wrong, noAnswer, notRun, total, percent } = table.score
  console.log(`\n${right}/${total} right (${percent}%), ${wrong} wrong, ${noAnswer} no answer, ${notRun} not run. Run id: ${runId}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
