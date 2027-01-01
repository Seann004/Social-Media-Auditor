import { describe, expect, it } from 'vitest'
import { changeOf, draftOf, holds, isChanged, rebase, setItem, setItemOn, setSection, tickOf } from '../../../../src/features/assignments/sectionTicks'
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

  it('sets every item of a section that is on, and skips those that are off', () => {
    const next = setSection(start, work.items.filter((i) => i.category === 'Privacy'), MEI, true)
    expect(['a1', 'a2', 'a3'].map((id) => holds(next, id, MEI))).toEqual([true, true, false])
    expect(holds(start, 'a1', MEI)).toBe(false)
  })

  it('sets one item for one auditor', () => {
    expect(holds(setItem(start, 'a1', MEI, true), 'a1', MEI)).toBe(true)
    expect(holds(setItem(start, 'a1', ALI, false), 'a1', ALI)).toBe(false)
  })

  it('switches an item off and on again with the same auditors', () => {
    const off = setItemOn(start, 'a1', false)
    expect(changeOf(work, off, [ALI, MEI])).toMatchObject({ off: ['a1'], on: [] })
    const back = setItemOn(off, 'a1', true)
    expect(holds(back, 'a1', ALI)).toBe(true)
    expect(isChanged(start, back)).toBe(false)
  })

  it('sends only the switches that changed', () => {
    expect(changeOf(work, setItemOn(start, 'a3', true), [ALI, MEI])).toMatchObject({ revision: 4, off: [], on: ['a3'] })
  })

  it('puts the own changes on top of work that was read again', () => {
    const mine = setItem(start, 'a1', MEI, true)
    const now = draftOf(headWork({ items: work.items.map((i) => (i.itemId === 'b1' ? { ...i, on: false } : i)) }), [ALI, MEI])
    const next = rebase(mine, start, now)
    expect(holds(next, 'a1', MEI)).toBe(true)
    expect(next.on.has('b1')).toBe(false)
  })
})
