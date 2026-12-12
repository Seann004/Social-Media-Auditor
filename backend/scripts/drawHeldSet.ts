/**
 * Draws an app's held-back items once, over one or more answers files of that app, and writes "set" into every item.
 * Free: no AI, no database. Run it once per app; after that the held-back set never changes.
 *
 * Run from backend/:  npx tsx scripts/drawHeldSet.ts --answers <file> [--answers <file> ...] [--held 12] [--seed <n>]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { drawHeldSet, parseExpected } from './knownAnswerScore.js'

const DEFAULT_HELD = 12
const args = process.argv.slice(2)
const valuesOf = (name: string): string[] => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]] : []))

function main(): void {
  const files = valuesOf('answers')
  if (files.length === 0) throw new Error('Give at least one answers file with --answers <file>.')
  const held = Number(valuesOf('held')[0] ?? DEFAULT_HELD)
  if (!Number.isInteger(held) || held < 1) throw new Error('--held must be a whole number of 1 or more.')
  const seedArg = valuesOf('seed')[0]
  const seed = seedArg === undefined ? Math.floor(Math.random() * 1_000_000) : Number(seedArg)
  if (!Number.isInteger(seed)) throw new Error('--seed must be a whole number.')

  // Every item is read as "tune" first, so a file without sets yet can be drawn.
  const raw = files.map((file) => ({ file, list: JSON.parse(readFileSync(file, 'utf8')) as Array<Record<string, unknown>> }))
  const pool = raw.flatMap(({ list }) => parseExpected(JSON.stringify(list.map((item) => ({ ...item, set: 'tune' })))))
  const heldIds = drawHeldSet(pool, held, seed)

  console.log(`Held-back set drawn with seed ${seed} (${heldIds.size} of ${pool.length} items):`)
  for (const { file, list } of raw) {
    const next = list.map((item) => ({ ...item, set: heldIds.has(String(item.itemId)) ? 'held' : 'tune' }))
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`)
    const mine = next.filter((item) => item.set === 'held')
    console.log(`  ${file}: ${mine.length} held`)
    for (const item of mine) console.log(`    ${String(item.itemId)}  expected ${String(item.expected)}`)
  }
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
