import { describe, expect, it } from 'vitest'
import type { AiPart } from '../../../../src/features/evidence/aiTypes.js'
import type { AppMap } from '../../../../src/features/evidence/appMap.js'
import { judgeReserveOf, noteSent, questionCost } from '../../../../src/features/evidence/mapCost.js'
import { createMeter } from '../../../../src/features/evidence/runnerShared.js'

/** What a question costs before it is sent: saved pages are paid for in full once, and new pages don't change that. */
const SAVED = 'Saved pages. '.repeat(20_000)
const saved: AiPart = { type: 'text', text: SAVED, cache: 'hour' }
const later = (text: string): AiPart => ({ type: 'text', text, cache: true })
const question: AiPart = { type: 'text', text: 'The question' }
const MINUTE = 60_000

describe('questionCost', () => {
  it('still counts the saved pages at their lower price after a question about other pages', () => {
    const meter = createMeter()
    noteSent(meter, [saved, question], 0)
    noteSent(meter, [later('Only a few pages.'), question], MINUTE)
    expect(questionCost(meter, '', [saved, question], 2 * MINUTE)).toBeLessThan(questionCost(createMeter(), '', [saved, question], 0) / 2)
  })

  it('counts the saved pages at a twentieth after they were sent, also with new pages behind them', () => {
    const meter = createMeter()
    const first = questionCost(meter, '', [saved, question], 0)
    noteSent(meter, [saved, question], 0)
    const second = questionCost(meter, '', [saved, later('A new page.'), question], 50 * MINUTE)
    expect(second).toBeLessThan(first / 10)
  })

  it('counts them in full again after an hour, and new pages after five minutes', () => {
    const meter = createMeter()
    const first = questionCost(meter, '', [saved, question], 0)
    const added = later('New. '.repeat(20_000))
    noteSent(meter, [saved, added, question], 0)
    expect(questionCost(meter, '', [saved, question], 60 * MINUTE)).toBe(first)
    expect(questionCost(meter, '', [saved, added, question], 10 * MINUTE)).toBeGreaterThan(3 * questionCost(meter, '', [saved, added, question], MINUTE))
  })
})

describe('judgeReserveOf', () => {
  const mapOf = (text: string): AppMap => ({ pages: [{ pageId: 'p', kind: 'screen', title: '', url: '', account: null, savedAt: '', screenshotPath: null, passages: [{ id: 'x', pageId: 'p', position: 0, kind: 'text', text }] }], sweeps: [] })

  it('keeps back the price of reused pages, not of new ones', () => {
    expect(judgeReserveOf(mapOf('word '.repeat(80_000)))).toBeLessThan(40_000)
  })
})
