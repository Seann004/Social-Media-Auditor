import { describe, expect, it } from 'vitest'
import { auditCounts, auditStateText, isWaitingLong, itemsAndPrice, priceText, screensText } from '../../../../src/features/evidence/auditState'
import { makeAudit, makeAuditOffer } from '../../../../src/features/evidence/testFixtures'

const NOW = new Date(2026, 11, 27, 20, 0)
const at = (day: number, hour: number, minute: number): string => new Date(2026, 11, day, hour, minute).toISOString()

describe('what an audit says about itself', () => {
  it('counts what is done, answered and still open', () => {
    expect(auditCounts(makeAudit())).toBe('48 of 122 done · 31 answered · 17 need a closer look')
    expect(auditCounts(makeAudit({}, { waiting: 1 }))).toBe('48 of 122 done · 31 answered · 1 needs a closer look')
    expect(auditCounts(makeAudit({}, { waiting: 0 }))).toBe('48 of 122 done · 31 answered')
  })

  it.each([
    ['later today', at(27, 23, 5), 'Goes on at 23:05'],
    ['tomorrow', at(28, 9, 10), 'Goes on tomorrow at 09:10'],
    ['later than that', at(30, 9, 10), 'Goes on 30 Dec at 09:10'],
  ])('says when it goes on: %s', (_name, continuesAt, text) => {
    const run = makeAudit({ status: 'queued' }, { continuesAt })
    expect(auditStateText(run, NOW)).toBe(text)
    expect(isWaitingLong(run, NOW)).toBe(true)
  })

  it.each([
    ['only for a moment', at(27, 20, 1)],
    ['for a time that is over', at(27, 19, 0)],
    ['for no time', null],
  ])('says nothing about a wait %s', (_name, continuesAt) => {
    const run = makeAudit({ status: 'queued' }, { continuesAt })
    expect(auditStateText(run, NOW)).toBe('Auditing the checklist')
    expect(isWaitingLong(run, NOW)).toBe(false)
  })

  it('says that it waits for its first turn', () => {
    expect(auditStateText(makeAudit({ status: 'queued', startedAt: null }), NOW)).toBe('Waiting to start')
  })

  it('says that it is being stopped, also while it waits', () => {
    expect(auditStateText(makeAudit({ status: 'queued' }, { continuesAt: at(28, 9, 10), stopping: true }), NOW)).toBe('Stopping…')
  })
})

describe('what an audit costs', () => {
  it.each([
    [{ low: 5, high: 13 }, 15, 'about $5–13'],
    [{ low: 0, high: 1 }, 15, 'up to $1'],
    [{ low: 15, high: 15 }, 15, 'about $15'],
    [{ low: 5, high: 7.5 }, 7.5, 'about $5–7.50'],
  ])('%o', (estimate, limitUsd, text) => {
    expect(priceText(makeAuditOffer({ estimate, limitUsd }))).toBe(text)
  })

  it('is said beside the items, with the limit', () => {
    expect(itemsAndPrice(makeAuditOffer())).toBe('122 items · about $5–13 · stops at $15')
    expect(itemsAndPrice(makeAuditOffer({ items: 1, estimate: { low: 0, high: 1 }, limitUsd: 7.5 }))).toBe('1 item · up to $1 · stops at $7.50')
  })

  it('is left out with the free AI, and without items', () => {
    expect(itemsAndPrice(makeAuditOffer({ estimate: null, limitUsd: null }))).toBe('122 items')
    expect(itemsAndPrice(makeAuditOffer({ items: 0, estimate: { low: 0, high: 0 } }))).toBe('0 items')
  })
})

describe('the saved screens', () => {
  it('are counted, with the day', () => {
    expect(screensText({ count: 84, savedAt: at(26, 9, 0) })).toBe('84 screens saved 26 Dec')
    expect(screensText({ count: 1, savedAt: at(26, 9, 0) })).toBe('1 screen saved 26 Dec')
  })
})
