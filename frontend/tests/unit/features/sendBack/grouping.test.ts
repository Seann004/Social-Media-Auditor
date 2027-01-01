import { describe, expect, it } from 'vitest'
import { groupSentBack, waitingQuestions } from '../../../../src/features/sendBack/grouping'
import type { SendBackRow } from '../../../../src/features/sendBack/types'

const row = (id: string, itemId: string, sentAt: string, answeredAt: string | null = null, userId = 'ali'): SendBackRow => ({
  id, projectId: 'p1', itemId, userId, sentBy: 'head', note: `note ${id}`, sentAt, answeredAt,
})
const DAY1 = '2027-01-01T10:00:00.000Z'
const DAY2 = '2027-01-02T10:00:00.000Z'
const DAY3 = '2027-01-03T10:00:00.000Z'

describe('grouping the questions sent back', () => {
  it('puts questions still waiting first, then answered ones', () => {
    const groups = groupSentBack([row('1', 'done', DAY3, DAY3), row('2', 'open', DAY1)])
    expect(groups.map((g) => [g.itemId, g.waiting])).toEqual([['open', true], ['done', false]])
  })

  it('lists the notes of a question newest first', () => {
    const [group] = groupSentBack([row('old', 'q', DAY1), row('new', 'q', DAY2)])
    expect(group.notes.map((n) => n.id)).toEqual(['new', 'old'])
  })

  it('counts a question with one answered and one waiting note as waiting', () => {
    const [group] = groupSentBack([row('a', 'q', DAY1, DAY2), row('b', 'q', DAY3)])
    expect(group.waiting).toBe(true)
  })

  it('orders questions in the same state by their newest note, newest first', () => {
    const groups = groupSentBack([row('1', 'older', DAY1), row('2', 'newer', DAY2)])
    expect(groups.map((g) => g.itemId)).toEqual(['newer', 'older'])
  })

  it('has nothing to group when nothing was sent back', () => {
    expect(groupSentBack([])).toEqual([])
  })
})

describe('counting the questions that wait', () => {
  it('counts each waiting question once, whoever it went to', () => {
    expect(waitingQuestions([row('1', 'q', DAY1), row('2', 'q', DAY2, null, 'mei'), row('3', 'r', DAY1, DAY2)])).toBe(1)
  })
})
