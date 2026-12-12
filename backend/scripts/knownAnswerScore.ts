/**
 * The scoring table of a known-answer run (scoreApp.ts), for any app, kept apart so it can be tested without running
 * anything: the expected answers, the go-ahead, the worst-case token use, and right / wrong / no answer per item.
 *
 * To keep the score honest, every known answer is marked in its answers file as "tune" (may be looked at, and sampled, while
 * fixing the check) or "held" (never looked at while fixing). Held items are scored only all together, in a gate run, so before
 * and after a change are always compared on the same items. drawHeldSet picks the held items once, by a printed seed.
 */
import { basename, dirname, join } from 'node:path'
import { runTokenCap } from '../src/features/evidence/appBudget.js'
import { z } from 'zod'
import {
  APP_MAX_SIGN_IN_STEPS,
  APP_MAX_STEPS_WIDE_CHECK,
  APP_STEP_INPUT_TOKENS,
  APP_STEP_OUTPUT_TOKENS,
  MAX_INPUT_TOKENS_PER_CALL,
  MAX_OUTPUT_TOKENS_PER_CALL,
} from '../src/features/evidence/config.js'

export type ScoreSet = 'tune' | 'held'

export interface ExpectedAnswer {
  itemId: string
  expected: 'yes' | 'no'
  /** Written in the answers file (see drawHeldSet). */
  set: ScoreSet
}

export type Verdict = 'right' | 'wrong' | 'no answer' | 'not run'

export interface ScoreRow extends ExpectedAnswer {
  got: string | null
  verdict: Verdict
}

export interface ScoreTable {
  rows: ScoreRow[]
  score: { right: number; wrong: number; noAnswer: number; notRun: number; total: number; percent: number }
}

const expectedSchema = z.array(
  z.object({
    itemId: z.string().min(1),
    expected: z.enum(['yes', 'no']),
    set: z.enum(['tune', 'held'], { message: 'set must be "tune" or "held"' }),
  }),
)

/** The expected answers file: a list of item ids with "yes" or "no". Throws on an empty list or any other answer. */
export function parseExpected(json: string): ExpectedAnswer[] {
  const list = expectedSchema.parse(JSON.parse(json))
  if (list.length === 0) throw new Error('Add the expected answers first: a list of {"itemId": "...", "expected": "yes" | "no"}.')
  const seen = new Set<string>()
  for (const { itemId } of list) {
    if (seen.has(itemId)) throw new Error(`Item ${itemId} is listed twice in the answers file.`)
    seen.add(itemId)
  }
  return list
}

/** Where the history of an answers file is kept: one per file, in a hidden folder beside it (not in git). */
export function historyPathOf(answersPath: string): string {
  return join(dirname(answersPath), '.history', basename(answersPath))
}

/** Where gate results of an answers file are saved (not in git). */
export function resultsDirOf(answersPath: string): string {
  return join(dirname(answersPath), '.results')
}

export const groupOf = (answer: ExpectedAnswer): ScoreSet => answer.set

/** How many times each item has been scored, by item id. */
export type ScoreHistory = Readonly<Record<string, number>>

/** Below this many items in the group, the run warns that the score says little. */
export const MIN_FAIR_POOL = 10

/** A repeatable random number source (mulberry32): the same seed gives the same numbers. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface SampleOptions {
  count: number
  seed: number
  history: ScoreHistory
}

const shuffled = <T>(list: readonly T[], random: () => number): T[] =>
  list.map((value) => ({ value, tie: random() })).sort((a, b) => a.tie - b.tie).map(({ value }) => value)

/** Up to `count` tune items, those scored least often first, ties broken by the seed. Held items are never sampled. */
export function sampleItems(pool: readonly ExpectedAnswer[], opts: SampleOptions): ExpectedAnswer[] {
  const group = pool.filter((e) => groupOf(e) === 'tune')
  if (group.length === 0) throw new Error('There are no tune items with answers in the file: add answers for more items.')
  const random = seededRandom(opts.seed)
  return group
    .map((e) => ({ e, times: opts.history[e.itemId] ?? 0, tie: random() }))
    .sort((a, b) => a.times - b.times || a.tie - b.tie)
    .slice(0, Math.max(0, opts.count))
    .map(({ e }) => e)
}

/** Every held-back item, in file order: what a gate run scores, the same items each time. */
export function gateItems(pool: readonly ExpectedAnswer[]): ExpectedAnswer[] {
  const held = pool.filter((e) => groupOf(e) === 'held')
  if (held.length === 0) throw new Error('There are no held-back items in the answers file.')
  return held
}

/**
 * The ids to hold back, drawn once by the seed: about the pool's share of "no" answers (at least one when the pool has any),
 * the rest "yes", never more than the pool has.
 */
export function drawHeldSet(pool: readonly ExpectedAnswer[], count: number, seed: number): Set<string> {
  const random = seededRandom(seed)
  const noes = shuffled(pool.filter((e) => e.expected === 'no'), random)
  const yeses = shuffled(pool.filter((e) => e.expected === 'yes'), random)
  const want = Math.min(count, pool.length)
  const noWanted = noes.length === 0 ? 0 : Math.max(1, Math.round((want * noes.length) / pool.length))
  const noTaken = Math.min(noes.length, Math.max(noWanted, want - yeses.length))
  return new Set([...noes.slice(0, noTaken), ...yeses.slice(0, want - noTaken)].map((e) => e.itemId))
}

export interface SampleMessageInput {
  /** Null for a gate run, which scores every held-back item. */
  seed: number | null
  picked: readonly ExpectedAnswer[]
  /** How many items the group has in all. */
  groupSize: number
}

export function sampleMessage({ seed, picked, groupSize }: SampleMessageInput): string {
  const group = seed === null ? 'held-back items' : 'tune items'
  const lines = [
    seed === null
      ? `Gate run: scoring every held-back item (${picked.length}), the same ones each time:`
      : `Scoring ${picked.length} of ${groupSize} tune items (seed ${seed}, give --seed ${seed} to pick the same again):`,
  ]
  lines.push(...picked.map((e) => `  ${e.itemId}  expected ${e.expected}`))
  if (groupSize < MIN_FAIR_POOL) lines.push(`Warning: too few ${group} for a fair score (${groupSize}, want ${MIN_FAIR_POOL} or more); add more answers.`)
  return lines.join('\n')
}

/** The history with each scored item counted once more; earlier entries are kept. */
export function withScored(history: ScoreHistory, itemIds: readonly string[]): Record<string, number> {
  return itemIds.reduce<Record<string, number>>((next, id) => ({ ...next, [id]: (next[id] ?? 0) + 1 }), { ...history })
}

const historySchema = z.record(z.string(), z.number().int().nonnegative())

/** The history file's contents; a missing file (null) is an empty history. */
export function parseHistory(json: string | null): Record<string, number> {
  return json === null ? {} : historySchema.parse(JSON.parse(json))
}

export const goAheadGiven = (args: readonly string[]): boolean => args.includes('--yes')

/**
 * The most tokens the run can use: every item using the wide step budget plus every sign-in step (which still ask the AI),
 * a full judge call and its second check; but never more than the run's cap for that many items plus the one AI call that
 * may pass it.
 */
export function worstCaseTokens(itemCount: number): number {
  const step = APP_STEP_INPUT_TOKENS + APP_STEP_OUTPUT_TOKENS
  const judgeCall = MAX_INPUT_TOKENS_PER_CALL + MAX_OUTPUT_TOKENS_PER_CALL
  const perItem = (APP_MAX_STEPS_WIDE_CHECK + APP_MAX_SIGN_IN_STEPS) * step + 2 * judgeCall
  return Math.min(runTokenCap(itemCount) + judgeCall, itemCount * perItem)
}

export function planMessage(itemCount: number): string {
  return [
    `This checks ${itemCount} items in the app with the paid AI and uses at most ${worstCaseTokens(itemCount).toLocaleString('en-US')} tokens.`,
    'Nothing has run yet. Run again with --yes to start.',
  ].join('\n')
}

function verdictOf(expected: ExpectedAnswer['expected'], got: string | null | undefined): Verdict {
  if (got === undefined) return 'not run'
  if (got === null) return 'no answer'
  return got === expected ? 'right' : 'wrong'
}

export function scoreAnswers(expected: readonly ExpectedAnswer[], suggestions: ReadonlyArray<{ itemId: string; suggestedResult: string | null }>): ScoreTable {
  const gotOf = new Map(suggestions.map((s) => [s.itemId, s.suggestedResult]))
  const rows = expected.map((e) => {
    const got = gotOf.get(e.itemId)
    return { ...e, got: got ?? null, verdict: verdictOf(e.expected, got) }
  })
  const count = (verdict: Verdict): number => rows.filter((r) => r.verdict === verdict).length
  const right = count('right')
  return {
    rows,
    score: {
      right,
      wrong: count('wrong'),
      noAnswer: count('no answer'),
      notRun: count('not run'),
      total: rows.length,
      percent: rows.length === 0 ? 0 : Math.round((right / rows.length) * 100),
    },
  }
}
