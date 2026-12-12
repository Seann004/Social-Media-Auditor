import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runTokenCap } from '../../../src/features/evidence/appBudget.js'
import {
  goAheadGiven,
  groupOf,
  MIN_FAIR_POOL,
  parseExpected,
  parseHistory,
  planMessage,
  sampleItems,
  sampleMessage,
  scoreAnswers,
  setOf,
  withScored,
  worstCaseTokens,
  type ExpectedAnswer,
  historyPathOf,
} from '../../../scripts/knownAnswerScore.js'
import { APP_MAX_SIGN_IN_STEPS, APP_MAX_STEPS_WIDE_CHECK, APP_MAX_TOKENS_PER_RUN, APP_STEP_INPUT_TOKENS, APP_STEP_OUTPUT_TOKENS, MAX_INPUT_TOKENS_PER_CALL, MAX_OUTPUT_TOKENS_PER_CALL } from '../../../src/features/evidence/config.js'

/** The known-answer scoring table, without running anything. */
describe('scoreAnswers', () => {
  const expected = [
    { itemId: 'a', expected: 'yes' as const },
    { itemId: 'b', expected: 'no' as const },
    { itemId: 'c', expected: 'yes' as const },
    { itemId: 'd', expected: 'no' as const },
  ]

  it('marks each item right, wrong, no answer or not run, and works out the score', () => {
    const table = scoreAnswers(expected, [
      { itemId: 'a', suggestedResult: 'yes' },
      { itemId: 'b', suggestedResult: 'yes' },
      { itemId: 'c', suggestedResult: null },
    ])
    expect(table.rows.map((r) => [r.itemId, r.verdict])).toEqual([
      ['a', 'right'],
      ['b', 'wrong'],
      ['c', 'no answer'],
      ['d', 'not run'],
    ])
    expect(table.score).toEqual({ right: 1, wrong: 1, noAnswer: 1, notRun: 1, total: 4, percent: 25 })
  })

  it('counts "partially" as wrong for a yes or no item', () => {
    const table = scoreAnswers([{ itemId: 'a', expected: 'yes' }], [{ itemId: 'a', suggestedResult: 'partially' }])
    expect(table.rows[0]?.verdict).toBe('wrong')
  })
})

describe('the go-ahead', () => {
  it('starts only with --yes', () => {
    expect(goAheadGiven(['--project', 'p'])).toBe(false)
    expect(goAheadGiven(['--project', 'p', '--yes'])).toBe(true)
  })

  it('the message before starting gives the item count and the most tokens it can use', () => {
    const message = planMessage(5)
    expect(message).toContain('5 items')
    expect(message).toContain(worstCaseTokens(5).toLocaleString('en-US'))
    expect(message).toContain('--yes')
  })

  it('counts sign-in steps, the judge and its second check for each item', () => {
    const step = APP_STEP_INPUT_TOKENS + APP_STEP_OUTPUT_TOKENS
    const judgeCall = MAX_INPUT_TOKENS_PER_CALL + MAX_OUTPUT_TOKENS_PER_CALL
    expect(worstCaseTokens(1)).toBe(Math.min(runTokenCap(1) + judgeCall, (APP_MAX_STEPS_WIDE_CHECK + APP_MAX_SIGN_IN_STEPS) * step + 2 * judgeCall))
  })

  it('estimates the run’s cap for that many items, plus the one AI call that may pass it', () => {
    const judgeCall = MAX_INPUT_TOKENS_PER_CALL + MAX_OUTPUT_TOKENS_PER_CALL
    expect(worstCaseTokens(6)).toBe(runTokenCap(6) + judgeCall)
    expect(worstCaseTokens(1)).toBeLessThan(worstCaseTokens(2))
    expect(worstCaseTokens(1_000)).toBe(APP_MAX_TOKENS_PER_RUN + judgeCall)
  })
})

describe('parseExpected', () => {
  it('reads a list of item ids with yes or no', () => {
    expect(parseExpected('[{"itemId":"x","expected":"yes"}]')).toEqual([{ itemId: 'x', expected: 'yes' }])
  })

  it('refuses an empty list or a wrong answer', () => {
    expect(() => parseExpected('[]')).toThrow(/expected answers/)
    expect(() => parseExpected('[{"itemId":"x","expected":"maybe"}]')).toThrow()
  })

  it('reads a set written by hand, and refuses one that is not tune or held', () => {
    expect(parseExpected('[{"itemId":"x","expected":"yes","set":"tune"}]')).toEqual([{ itemId: 'x', expected: 'yes', set: 'tune' }])
    expect(() => parseExpected('[{"itemId":"x","expected":"yes","set":"maybe"}]')).toThrow(/tune|held/)
  })
})

const ids = (n: number, prefix = 'item') => Array.from({ length: n }, (_, i) => `${prefix}-${i}-${(i * 7919).toString(36)}`)
const pool = (n: number, set?: 'tune' | 'held'): ExpectedAnswer[] =>
  ids(n, set ?? 'item').map((itemId) => ({ itemId, expected: 'yes' as const, ...(set === undefined ? {} : { set }) }))

describe('the tune and held-back groups', () => {
  it('puts the same item id in the same group every time', () => {
    for (const id of ids(20)) expect(setOf(id)).toBe(setOf(id))
  })

  it('holds back about half of the items', () => {
    const held = ids(200).filter((id) => setOf(id) === 'held').length
    expect(held).toBeGreaterThanOrEqual(70)
    expect(held).toBeLessThanOrEqual(130)
  })

  it('a set written in the answers file wins over the rule', () => {
    const id = ids(50).find((i) => setOf(i) === 'held') as string
    expect(groupOf({ itemId: id, expected: 'yes', set: 'tune' })).toBe('tune')
    expect(groupOf({ itemId: id, expected: 'yes' })).toBe('held')
  })
})

describe('sampleItems', () => {
  const both = [...pool(20, 'held'), ...pool(20, 'tune')]

  it('gives the same items in the same order for the same seed', () => {
    const a = sampleItems(both, { count: 6, seed: 42, from: 'held', history: {} })
    const b = sampleItems(both, { count: 6, seed: 42, from: 'held', history: {} })
    expect(a.map((e) => e.itemId)).toEqual(b.map((e) => e.itemId))
  })

  it('gives a different sample for a different seed', () => {
    const a = sampleItems(both, { count: 6, seed: 1, from: 'held', history: {} })
    const b = sampleItems(both, { count: 6, seed: 2, from: 'held', history: {} })
    expect(a.map((e) => e.itemId)).not.toEqual(b.map((e) => e.itemId))
  })

  it('picks only from the group asked for: held by default, tune, or either', () => {
    const held = sampleItems(both, { count: 20, seed: 3, from: 'held', history: {} })
    expect(held.every((e) => groupOf(e) === 'held')).toBe(true)
    const tune = sampleItems(both, { count: 20, seed: 3, from: 'tune', history: {} })
    expect(tune.every((e) => groupOf(e) === 'tune')).toBe(true)
    const all = sampleItems(both, { count: 40, seed: 3, from: 'all', history: {} })
    expect(new Set(all.map(groupOf))).toEqual(new Set(['held', 'tune']))
  })

  it('never picks more than the group has, nor the same item twice', () => {
    const picked = sampleItems(both, { count: 100, seed: 4, from: 'held', history: {} })
    expect(picked).toHaveLength(20)
    expect(new Set(picked.map((e) => e.itemId)).size).toBe(20)
  })

  it('picks the items scored least often first', () => {
    const [a, b, c] = pool(3, 'held')
    for (const seed of [1, 2, 3, 4, 5]) {
      const picked = sampleItems([a, b, c], { count: 1, seed, from: 'held', history: { [a.itemId]: 2, [b.itemId]: 1 } })
      expect(picked.map((e) => e.itemId)).toEqual([c.itemId])
    }
  })

  it('refuses a group with no items, with a clear message', () => {
    expect(() => sampleItems(pool(5, 'tune'), { count: 3, seed: 1, from: 'held', history: {} })).toThrow(/no held-back items/i)
  })
})

describe('sampleMessage', () => {
  it('shows the seed, the group and the items picked', () => {
    const picked = pool(2, 'held')
    const message = sampleMessage({ seed: 77, from: 'held', picked, groupSize: 12 })
    expect(message).toContain('77')
    expect(message).toMatch(/held-back/)
    for (const e of picked) expect(message).toContain(e.itemId)
  })

  it('warns when the group is too small for a fair score, and not otherwise', () => {
    const warn = /too few held-back items for a fair score/
    expect(sampleMessage({ seed: 1, from: 'held', picked: pool(3, 'held'), groupSize: MIN_FAIR_POOL - 1 })).toMatch(warn)
    expect(sampleMessage({ seed: 1, from: 'held', picked: pool(3, 'held'), groupSize: MIN_FAIR_POOL })).not.toMatch(warn)
  })

  it('the cost before starting counts only the sampled items', () => {
    expect(planMessage(3)).toContain(worstCaseTokens(3).toLocaleString('en-US'))
  })
})

describe('the scoring history', () => {
  it('adds one to each scored item and keeps the earlier entries', () => {
    expect(withScored({ a: 1, b: 2 }, ['a', 'c'])).toEqual({ a: 2, b: 2, c: 1 })
  })

  it('a missing history file is an empty history', () => {
    expect(parseHistory(null)).toEqual({})
    expect(parseHistory('{"a":3}')).toEqual({ a: 3 })
  })
})

describe('app-neutral scoring files', () => {
  it('keeps one history per answers file', () => {
    expect(historyPathOf('scripts/knownAnswers/tiktok.json')).toBe(join('scripts/knownAnswers', '.history', 'tiktok.json'))
    expect(historyPathOf('scripts/knownAnswers/instagram.json')).not.toBe(historyPathOf('scripts/knownAnswers/tiktok.json'))
  })

  it('refuses an answers file that lists an item twice', () => {
    const twice = JSON.stringify([{ itemId: 'a', expected: 'yes', set: 'tune' }, { itemId: 'a', expected: 'no', set: 'held' }])
    expect(() => parseExpected(twice)).toThrow(/a.*twice/)
  })
})
