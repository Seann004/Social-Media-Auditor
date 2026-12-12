/**
 * Scores the app check on a real app's project against answers the auditor already knows (accuracy, part 4b).
 *
 * Run from backend/:  npx tsx scripts/scoreApp.ts --project <projectId> --answers <file> [--gate | --sample <n> [--seed <n>]] [--yes]
 *              or:  npx tsx scripts/scoreApp.ts --compare <before.json> <after.json>
 *   --answers  the expected answers, a list of {"itemId": "...", "expected": "yes" | "no", "set": "tune" | "held"}
 *              (one file per app in scripts/knownAnswers/; drawHeldSet.ts writes the sets)
 *   --gate     score every held-back item, the same ones each time: the score that decides whether a change is kept
 *   --sample   without --gate: how many tune items to score (default 6), least often scored first
 *   --seed     without --gate: repeat an earlier sample; random when not given, and always printed
 *   --yes      start the paid run. Without it, the script only shows the items and the most tokens it could use.
 *   --compare  read two saved gate results of the same answers file and print whether the change is kept. Runs nothing.
 *
 * With --yes it runs the app audit on those items only (as runAppAudit.ts does) and prints right / wrong / no answer per item
 * and the score, with right answers proven in the app counted apart from those proven only by other pages (such as help
 * pages), and the run's cost. A gate run saves its result in knownAnswers/.results/ (not in git). A tune run adds its items to that answers file's history (knownAnswers/.history/, not in git) so later runs
 * pick others.
 */
import 'dotenv/config'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { getSupabaseAdmin } from '../src/config/supabaseAdmin.js'
import { createSupabaseAppRepository } from '../src/features/evidence/supabaseAppRepository.js'
import { createSupabaseRepository } from '../src/features/evidence/supabaseRepository.js'
import { setupWarnings } from '../src/features/evidence/appSetupCheck.js'
import { runAppAuditOn } from './runAppAudit.js'
import {
  compareResults,
  costLine,
  gateItems,
  goAheadGiven,
  groupOf,
  historyPathOf,
  parseExpected,
  parseHistory,
  planMessage,
  resultsDirOf,
  sampleItems,
  sampleMessage,
  scoreAnswers,
  withScored,
  type ExpectedAnswer,
  type ScoreResult,
} from './knownAnswerScore.js'

const DEFAULT_SAMPLE = 6

const args = process.argv.slice(2)
const flag = (name: string): string | null => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? (args[at + 1] ?? '') : null
}

interface Picked {
  items: ExpectedAnswer[]
  message: string
}

function pickItems(pool: readonly ExpectedAnswer[], historyFile: string): Picked {
  if (args.includes('--gate')) {
    const items = gateItems(pool)
    return { items, message: sampleMessage({ seed: null, picked: items, groupSize: items.length }) }
  }
  const count = Number(flag('sample') ?? DEFAULT_SAMPLE)
  if (!Number.isInteger(count) || count < 1) throw new Error('--sample must be a whole number of 1 or more.')
  const seedFlag = flag('seed')
  const seed = seedFlag === null ? Math.floor(Math.random() * 1_000_000) : Number(seedFlag)
  if (!Number.isInteger(seed)) throw new Error('--seed must be a whole number.')
  const history = parseHistory(existsSync(historyFile) ? readFileSync(historyFile, 'utf8') : null)
  const items = sampleItems(pool, { count, seed, history })
  const groupSize = pool.filter((e) => groupOf(e) === 'tune').length
  return { items, message: sampleMessage({ seed, picked: items, groupSize }) }
}

function compareSaved(): void {
  const at = args.indexOf('--compare')
  const [beforeFile, afterFile] = [args[at + 1], args[at + 2]]
  if (!beforeFile || !afterFile) throw new Error('Give two saved results: --compare <before.json> <after.json>.')
  const read = (file: string): ScoreResult => JSON.parse(readFileSync(file, 'utf8')) as ScoreResult
  const { lines } = compareResults(read(beforeFile), read(afterFile))
  console.log(lines.join('\n'))
}

async function main(): Promise<void> {
  if (args.includes('--compare')) return compareSaved()
  const projectId = flag('project')
  if (!projectId) throw new Error('Give the project with --project <projectId>.')
  const answersFile = flag('answers')
  if (!answersFile) throw new Error('Give the answers file with --answers <file>.')
  const pool = parseExpected(readFileSync(answersFile, 'utf8'))
  const historyFile = historyPathOf(answersFile)
  const gate = args.includes('--gate')
  const { items: expected, message } = pickItems(pool, historyFile)
  console.log(message)
  console.log(planMessage(expected.length))
  const setupAdmin = getSupabaseAdmin()
  if (setupAdmin) {
    for (const warning of setupWarnings(await createSupabaseAppRepository(setupAdmin).listTestAccounts(projectId))) console.log(`Setup: ${warning}`)
  }
  if (!goAheadGiven(args)) return

  const { runId } = await runAppAuditOn(projectId, expected.map((e) => e.itemId))
  if (!gate) {
    const history = parseHistory(existsSync(historyFile) ? readFileSync(historyFile, 'utf8') : null)
    mkdirSync(dirname(historyFile), { recursive: true })
    writeFileSync(historyFile, `${JSON.stringify(withScored(history, expected.map((e) => e.itemId)), null, 2)}\n`)
  }
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set.')
  const repo = createSupabaseRepository(admin)
  const suggestions = await repo.listSuggestions(runId)
  const steps = await createSupabaseAppRepository(admin).listSteps(runId)
  const stepPageIds = new Set(steps.flatMap((step) => (step.pageId === null ? [] : [step.pageId])))
  const table = scoreAnswers(expected, suggestions.filter((s) => s.originSuggestionId === null), stepPageIds)
  const tokensUsed = (await repo.getRun(runId))?.tokensUsed ?? 0
  console.log(`\nKnown-answer score, ${gate ? 'every held-back item (gate)' : 'tune items (fixes may have looked at these)'}`)
  for (const row of table.rows) {
    const proof = row.proof === null ? '' : ` (${row.proof})`
    console.log(`  ${row.verdict.padEnd(9)}  ${row.itemId}  expected ${row.expected}, got ${row.got ?? 'no answer'}${proof}`)
  }
  const { right, rightInApp, rightNotInApp, wrong, noAnswer, notRun, total, percent } = table.score
  console.log(`\n${right}/${total} right (${percent}%): ${rightInApp} proven in the app, ${rightNotInApp} only by other pages such as help pages.`)
  console.log(`${wrong} wrong, ${noAnswer} no answer, ${notRun} not run. Cost: ${costLine(tokensUsed)}. Run id: ${runId}`)
  if (gate) {
    const result: ScoreResult = { answersFile: basename(answersFile), projectId, runId, at: new Date().toISOString(), tokensUsed, itemIds: expected.map((e) => e.itemId), score: table.score }
    const dir = resultsDirOf(answersFile)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${basename(answersFile, '.json')}-${runId}.json`)
    writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`)
    console.log(`Gate result saved: ${file}`)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
