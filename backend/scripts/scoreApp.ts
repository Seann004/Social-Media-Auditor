/**
 * Scores the app check on a real app's project against answers the auditor already knows (accuracy, part 4b).
 *
 * Run from backend/:  npx tsx scripts/scoreApp.ts --project <projectId> --answers <file> [--sample <n>] [--seed <n>] [--from held|tune|all] [--yes]
 *   --answers  the expected answers, a list of {"itemId": "...", "expected": "yes" | "no", "set"?: "tune" | "held"}
 *              (one file per app in scripts/knownAnswers/)
 *   --sample   how many items to score (default 6), picked from the group, least often scored first
 *   --seed     repeat an earlier sample; random when not given, and always printed
 *   --from     the group to pick from: held (default: the honest score), tune (items fixes may look at), or all
 *   --yes      start the paid run. Without it, the script only shows the sample and the most tokens it could use.
 *
 * With --yes it runs the app audit on the sampled items only (as runAppAudit.ts does), prints right / wrong / no answer per
 * item and the score, and adds the sampled items to that answers file's history (knownAnswers/.history/, not in git) so later runs pick others.
 */
import 'dotenv/config'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { getSupabaseAdmin } from '../src/config/supabaseAdmin.js'
import { createSupabaseRepository } from '../src/features/evidence/supabaseRepository.js'
import { runAppAuditOn } from './runAppAudit.js'
import { goAheadGiven, historyPathOf, groupOf, parseExpected, parseHistory, planMessage, sampleItems, sampleMessage, scoreAnswers, withScored, type SampleOptions } from './knownAnswerScore.js'

const DEFAULT_SAMPLE = 6

const args = process.argv.slice(2)
const flag = (name: string): string | null => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? (args[at + 1] ?? '') : null
}

async function main(): Promise<void> {
  const projectId = flag('project')
  if (!projectId) throw new Error('Give the project with --project <projectId>.')
  const answersFile = flag('answers')
  if (!answersFile) throw new Error('Give the answers file with --answers <file>.')
  const pool = parseExpected(readFileSync(answersFile, 'utf8'))
  const historyFile = historyPathOf(answersFile)
  const from = flag('from') ?? 'held'
  if (from !== 'held' && from !== 'tune' && from !== 'all') throw new Error('--from must be held, tune or all.')
  const count = Number(flag('sample') ?? DEFAULT_SAMPLE)
  if (!Number.isInteger(count) || count < 1) throw new Error('--sample must be a whole number of 1 or more.')
  const seedFlag = flag('seed')
  const seed = seedFlag === null ? Math.floor(Math.random() * 1_000_000) : Number(seedFlag)
  if (!Number.isInteger(seed)) throw new Error('--seed must be a whole number.')
  const history = parseHistory(existsSync(historyFile) ? readFileSync(historyFile, 'utf8') : null)
  const opts: SampleOptions = { count, seed, from, history }
  const expected = sampleItems(pool, opts)
  const groupSize = pool.filter((e) => from === 'all' || groupOf(e) === from).length
  console.log(sampleMessage({ seed, from, picked: expected, groupSize }))
  console.log(planMessage(expected.length))
  if (!goAheadGiven(args)) return

  const { runId } = await runAppAuditOn(projectId, expected.map((e) => e.itemId))
  mkdirSync(dirname(historyFile), { recursive: true })
  writeFileSync(historyFile, `${JSON.stringify(withScored(history, expected.map((e) => e.itemId)), null, 2)}\n`)
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set.')
  const suggestions = await createSupabaseRepository(admin).listSuggestions(runId)
  const table = scoreAnswers(expected, suggestions.filter((s) => s.originSuggestionId === null))
  console.log(`\nKnown-answer score, ${from === 'held' ? 'held-back items' : from === 'tune' ? 'tune items (fixes may have looked at these)' : 'held-back and tune items'}`)
  for (const row of table.rows) console.log(`  ${row.verdict.padEnd(9)}  ${row.itemId}  expected ${row.expected}, got ${row.got ?? 'no answer'}`)
  const { right, wrong, noAnswer, notRun, total, percent } = table.score
  console.log(`\n${right}/${total} right (${percent}%), ${wrong} wrong, ${noAnswer} no answer, ${notRun} not run. Run id: ${runId}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
