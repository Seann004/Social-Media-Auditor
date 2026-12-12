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
  gateItems,
  compareResults,
  costLine,
  type ScoreResult,
  drawHeldSet,
  withScored,
  worstCaseTokens,
  type ExpectedAnswer,
  historyPathOf,
} from '../../../scripts/knownAnswerScore.js'
import { APP_MAX_SIGN_IN_STEPS, APP_MAX_STEPS_WIDE_CHECK, APP_MAX_TOKENS_PER_RUN, APP_STEP_INPUT_TOKENS, APP_STEP_OUTPUT_TOKENS, MAX_INPUT_TOKENS_PER_CALL, MAX_OUTPUT_TOKENS_PER_CALL } from '../../../src/features/evidence/config.js'

/** The known-answer scoring table, without running anything. */
describe('scoreAnswers', () => {
  const expected = [
    { itemId: 'a', expected: 'yes' as const, set: 'held' as const },
    { itemId: 'b', expected: 'no' as const, set: 'held' as const },
    { itemId: 'c', expected: 'yes' as const, set: 'held' as const },
    { itemId: 'd', expected: 'no' as const, set: 'held' as const },
  ]

  it('marks each item right, wrong, no answer or not run, and works out the score', () => {
    const table = scoreAnswers(expected, [
      { itemId: 'a', suggestedResult: 'yes', quotes: [] },
      { itemId: 'b', suggestedResult: 'yes', quotes: [] },
      { itemId: 'c', suggestedResult: null, quotes: [] },
    ], new Set())
    expect(table.rows.map((r) => [r.itemId, r.verdict])).toEqual([
      ['a', 'right'],
      ['b', 'wrong'],
      ['c', 'no answer'],
      ['d', 'not run'],
    ])
    expect(table.score).toEqual({ right: 1, rightInApp: 0, rightNotInApp: 1, wrong: 1, noAnswer: 1, notRun: 1, total: 4, percent: 25 })
  })

  it('counts "partially" as wrong for a yes or no item', () => {
    const table = scoreAnswers([{ itemId: 'a', expected: 'yes', set: 'held' }], [{ itemId: 'a', suggestedResult: 'partially', quotes: [] }], new Set())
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
  it('reads a list of item ids with yes or no and their group', () => {
    expect(parseExpected('[{"itemId":"x","expected":"yes","set":"tune"}]')).toEqual([{ itemId: 'x', expected: 'yes', set: 'tune' }])
  })

  it('refuses an empty list or a wrong answer', () => {
    expect(() => parseExpected('[]')).toThrow(/expected answers/)
    expect(() => parseExpected('[{"itemId":"x","expected":"maybe","set":"tune"}]')).toThrow()
  })

  it('refuses an answer without a set, or a set that is not tune or held', () => {
    expect(() => parseExpected('[{"itemId":"a","expected":"yes"}]')).toThrow(/set must be/)
    expect(() => parseExpected('[{"itemId":"x","expected":"yes","set":"maybe"}]')).toThrow(/tune|held/)
  })
})

const ids = (n: number, prefix = 'item') => Array.from({ length: n }, (_, i) => `${prefix}-${i}-${(i * 7919).toString(36)}`)
const pool = (n: number, set: 'tune' | 'held'): ExpectedAnswer[] => ids(n, set).map((itemId) => ({ itemId, expected: 'yes' as const, set }))
const ea = (itemId: string, set: 'tune' | 'held', expected: 'yes' | 'no' = 'yes'): ExpectedAnswer => ({ itemId, expected, set })

describe('the tune and held-back groups', () => {
  it('the group is the one written in the answers file', () => {
    expect(groupOf(ea('a', 'tune'))).toBe('tune')
    expect(groupOf(ea('a', 'held'))).toBe('held')
  })
})

describe('sampleItems', () => {
  const both = [...pool(20, 'held'), ...pool(20, 'tune')]

  it('gives the same items in the same order for the same seed', () => {
    const a = sampleItems(both, { count: 6, seed: 42, history: {} })
    const b = sampleItems(both, { count: 6, seed: 42, history: {} })
    expect(a.map((e) => e.itemId)).toEqual(b.map((e) => e.itemId))
  })

  it('gives a different sample for a different seed', () => {
    const a = sampleItems(both, { count: 6, seed: 1, history: {} })
    const b = sampleItems(both, { count: 6, seed: 2, history: {} })
    expect(a.map((e) => e.itemId)).not.toEqual(b.map((e) => e.itemId))
  })

  it('samples only tune items', () => {
    const picked = sampleItems([ea('h1', 'held'), ea('t1', 'tune'), ea('t2', 'tune')], { count: 5, seed: 1, history: {} })
    expect(picked.map((e) => e.itemId).sort()).toEqual(['t1', 't2'])
  })

  it('never picks more than the group has, nor the same item twice', () => {
    const picked = sampleItems(both, { count: 100, seed: 4, history: {} })
    expect(picked).toHaveLength(20)
    expect(new Set(picked.map((e) => e.itemId)).size).toBe(20)
  })

  it('picks the items scored least often first', () => {
    const [a, b, c] = pool(3, 'tune')
    for (const seed of [1, 2, 3, 4, 5]) {
      const picked = sampleItems([a, b, c], { count: 1, seed, history: { [a.itemId]: 2, [b.itemId]: 1 } })
      expect(picked.map((e) => e.itemId)).toEqual([c.itemId])
    }
  })

  it('refuses a file with no tune items, with a clear message', () => {
    expect(() => sampleItems(pool(5, 'held'), { count: 3, seed: 1, history: {} })).toThrow(/no tune items/i)
  })
})

describe('gate runs', () => {
  it('gate scores every held item, in file order', () => {
    expect(gateItems([ea('h2', 'held'), ea('t1', 'tune'), ea('h1', 'held')]).map((e) => e.itemId)).toEqual(['h2', 'h1'])
  })

  it('gate refuses a file with no held items', () => {
    expect(() => gateItems([ea('t1', 'tune')])).toThrow(/no held-back items/)
  })
})

describe('drawHeldSet', () => {
  const yesAndOneNo = [...Array.from({ length: 30 }, (_, i) => ea(`y${i}`, 'tune', 'yes')), ea('n1', 'tune', 'no')]

  it('draws the same held set for the same seed, with at least one "no"', () => {
    const a = drawHeldSet(yesAndOneNo, 12, 7)
    expect(a.size).toBe(12)
    expect(a.has('n1')).toBe(true)
    expect([...drawHeldSet(yesAndOneNo, 12, 7)]).toEqual([...a])
  })

  it('holds about the same share of "no" answers as the pool has', () => {
    const half = [...Array.from({ length: 10 }, (_, i) => ea(`y${i}`, 'tune', 'yes')), ...Array.from({ length: 10 }, (_, i) => ea(`n${i}`, 'tune', 'no'))]
    const held = drawHeldSet(half, 8, 3)
    expect([...held].filter((id) => id.startsWith('n'))).toHaveLength(4)
  })

  it('never holds more than the pool has', () => {
    expect(drawHeldSet([ea('a', 'tune'), ea('b', 'tune', 'no')], 12, 1).size).toBe(2)
  })
})

describe('sampleMessage', () => {
  it('shows the seed and the items picked', () => {
    const picked = pool(2, 'tune')
    const message = sampleMessage({ seed: 77, picked, groupSize: 12 })
    expect(message).toContain('77')
    expect(message).toMatch(/tune items/)
    for (const e of picked) expect(message).toContain(e.itemId)
  })

  it('a gate run says it scores every held-back item', () => {
    const message = sampleMessage({ seed: null, picked: pool(2, 'held'), groupSize: 2 })
    expect(message).toMatch(/every held-back item/)
  })

  it('warns when the group is too small for a fair score, and not otherwise', () => {
    const warn = /too few tune items for a fair score/
    expect(sampleMessage({ seed: 1, picked: pool(3, 'tune'), groupSize: MIN_FAIR_POOL - 1 })).toMatch(warn)
    expect(sampleMessage({ seed: 1, picked: pool(3, 'tune'), groupSize: MIN_FAIR_POOL })).not.toMatch(warn)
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

describe('in-app proof and the before/after verdict', () => {
  const ea3 = (id: string): ExpectedAnswer => ({ itemId: id, expected: 'yes', set: 'held' })

  it('labels a right answer in app only from a verified quote on a step page', () => {
    const t = scoreAnswers([ea3('a'), ea3('b'), ea3('c')], [
      { itemId: 'a', suggestedResult: 'yes', quotes: [{ pageId: 'p-step', verified: true }] },
      { itemId: 'b', suggestedResult: 'yes', quotes: [{ pageId: 'p-help', verified: true }, { pageId: 'p-step', verified: false }] },
      { itemId: 'c', suggestedResult: 'yes', quotes: [{ pageId: null, verified: true }] },
    ], new Set(['p-step']))
    expect(t.rows.map((r) => r.proof)).toEqual(['in app', 'not in app', 'not in app'])
    expect(t.score).toMatchObject({ right: 3, rightInApp: 1, rightNotInApp: 2 })
  })

  it('gives no proof label to an item with no answer or not run', () => {
    const t = scoreAnswers([ea3('a'), ea3('b')], [{ itemId: 'a', suggestedResult: null, quotes: [] }], new Set())
    expect(t.rows.map((r) => r.proof)).toEqual([null, null])
  })

  const result = (over: Partial<ScoreResult> & Partial<ScoreResult['score']>): ScoreResult => {
    const score = { right: 0, rightInApp: 0, rightNotInApp: 0, wrong: 0, noAnswer: 0, notRun: 0, total: 2, percent: 0 }
    const scoreKeys = Object.keys(score) as Array<keyof typeof score>
    const scorePart = Object.fromEntries(scoreKeys.filter((k) => over[k] !== undefined).map((k) => [k, over[k]]))
    return {
      answersFile: over.answersFile ?? 'tiktok.json',
      projectId: 'p',
      runId: 'r',
      at: '2026-12-14T00:00:00.000Z',
      tokensUsed: 0,
      itemIds: over.itemIds ?? ['a', 'b'],
      score: { ...score, ...scorePart },
    }
  }

  it('keeps a change only when in-app right answers rise and wrong answers do not', () => {
    const before = result({ rightInApp: 2, wrong: 1 })
    expect(compareResults(before, result({ rightInApp: 3, wrong: 1 })).kept).toBe(true)
    expect(compareResults(before, result({ rightInApp: 3, wrong: 2 })).kept).toBe(false)
    expect(compareResults(before, result({ rightInApp: 2, wrong: 0 })).kept).toBe(false)
  })

  it('refuses to compare results of different answers files or items', () => {
    expect(() => compareResults(result({}), result({ answersFile: 'other.json' }))).toThrow(/same answers file/)
    expect(() => compareResults(result({}), result({ itemIds: ['x'] }))).toThrow(/same items/)
  })

  it('does not keep a change when either run left items not run', () => {
    const out = compareResults(result({ rightInApp: 1 }), result({ rightInApp: 3, notRun: 1 }))
    expect(out.kept).toBe(false)
    expect(out.lines.join('\n')).toMatch(/not run/)
  })

  it('gives the cost of a run', () => {
    expect(costLine(310_609)).toBe('310,609 tokens, about $0.70')
  })
})

describe('draft answers files', () => {
  const draft = JSON.stringify([
    { itemId: 'd1', expected: 'yes', set: 'held', draft: true, question: 'Are teen accounts private by default?', source: 'https://help.example.test/teens', quote: 'Teen accounts are private by default.' },
    { itemId: 'd2', expected: 'no', set: 'tune', draft: true, question: 'Can anyone message a teen?', source: 'https://help.example.test/dm', quote: 'Only followers can message teens.' },
  ])

  it('reads a draft answer and keeps its question, source and quote', () => {
    const [first] = parseExpected(draft)
    expect(first).toMatchObject({ itemId: 'd1', draft: true, question: 'Are teen accounts private by default?', source: 'https://help.example.test/teens', quote: 'Teen accounts are private by default.' })
  })

  it('refuses a gate run on a file that still has draft answers', () => {
    expect(() => gateItems(parseExpected(draft))).toThrow('The answers file is still a draft: approve its answers first.')
  })

  it('marks draft items in a sample message', () => {
    const picked = parseExpected(draft).filter((e) => e.set === 'tune')
    expect(sampleMessage({ seed: 3, picked, groupSize: 1 })).toContain('d2  expected no  (draft)')
  })
})
