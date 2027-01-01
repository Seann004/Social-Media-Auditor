import { describe, expect, it } from 'vitest'
import { changeOf, draftOf, holds, isChanged, rebase, setItem, setSection, tickOf } from '../../../../src/features/assignments/sectionTicks'
import { ALI, MEI, headWork } from './sample'

const work = headWork()
const start = draftOf(work, [ALI, MEI])

describe('the ticks of Assign work', () => {
  it('ticks everyone everywhere in a project that was never divided', () => {
    const draft = draftOf(headWork({ divided: false, assignments: [] }), [ALI, MEI])
    expect(work.items.every((i) => holds(draft, i.itemId, ALI) && holds(draft, i.itemId, MEI))).toBe(true)
  })

  it('leaves out someone who is no longer on the project', () => {
    const draft = draftOf(headWork({ assignments: [{ itemId: 'a1', userId: 'gone' }] }), [ALI])
    expect(changeOf(work, draft, [ALI]).assignments).toEqual([])
  })

  it('tells all, some and none apart', () => {
    const tick = (ids: string[]) => tickOf(ids, (id) => holds(start, id, MEI))
    expect([tick(['b1']), tick(['a1', 'b1']), tick(['a1', 'a2']), tick([])]).toEqual(['all', 'some', 'none', 'none'])
  })

  it('sets every item of a section', () => {
    const next = setSection(start, ['a1', 'a2'], MEI, true)
    expect(['a1', 'a2', 'a3'].map((id) => holds(next, id, MEI))).toEqual([true, true, false])
    expect(holds(start, 'a1', MEI)).toBe(false)
  })

  it('sets one item for one auditor', () => {
    expect(holds(setItem(start, 'a1', MEI, true), 'a1', MEI)).toBe(true)
    expect(holds(setItem(start, 'a1', ALI, false), 'a1', ALI)).toBe(false)
  })

  it('never switches an item on or off, and keeps who does one that is off', () => {
    const draft = draftOf(headWork({ assignments: [{ itemId: 'a3', userId: ALI }] }), [ALI, MEI])
    expect(changeOf(work, draft, [ALI, MEI])).toEqual({ revision: 4, assignments: [{ itemId: 'a3', userId: ALI }], off: [], on: [] })
    expect(isChanged(start, draft)).toBe(true)
  })

  it('puts the own changes on top of work that was read again', () => {
    const mine = setItem(start, 'a1', MEI, true)
    const now = draftOf(headWork({ assignments: [{ itemId: 'c1', userId: ALI }] }), [ALI, MEI])
    const next = rebase(mine, start, now)
    expect([holds(next, 'a1', MEI), holds(next, 'c1', ALI), holds(next, 'b1', ALI)]).toEqual([true, true, false])
  })
})
