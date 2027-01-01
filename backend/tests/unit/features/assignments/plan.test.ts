import { describe, expect, it } from 'vitest'
import { assigneesForNewItem, planAssignmentChange } from '../../../../src/features/assignments/plan.js'
import type { AnswerRef, Assignment, ProjectWork, WorkChange, WorkItem } from '../../../../src/features/assignments/types.js'
import { ALI, MEI, UNDIVIDED, answers, byAi, divided, gives, item } from './kit.js'

const ITEMS = [item('i1'), item('i2'), item('i3', { category: 'B' })]
const to = (assignments: readonly Assignment[], over: Partial<WorkChange> = {}): WorkChange => ({ assignments, off: [], on: [], ...over })
const plan = (work: ProjectWork, change: WorkChange, rows: readonly AnswerRef[] = [], items: readonly WorkItem[] = ITEMS, settled: readonly string[] = ['i1', 'i2']) =>
  planAssignmentChange({ work, items, answers: rows, settled }, change)

describe('planAssignmentChange', () => {
  it('has no effects when nothing answered or submitted is touched', () => {
    expect(plan(divided(gives(ALI, 'i1', 'i2', 'i3')), to([...gives(ALI, 'i1', 'i2'), ...gives(MEI, 'i3')]))).toEqual({
      stopCounting: [], countAgain: [], reopen: [], lookAgain: [], unassigned: [],
    })
  })

  it('stops counting an answer whose item is taken away, and counts it again when given back', () => {
    const rows = answers(ALI, 'i1')
    const taken = divided(gives(MEI, 'i1'))
    expect(plan(divided(gives(ALI, 'i1')), to(gives(MEI, 'i1')), rows).stopCounting).toEqual(gives(ALI, 'i1'))
    expect(plan(taken, to([...gives(MEI, 'i1'), ...gives(ALI, 'i1')]), rows).countAgain).toEqual(gives(ALI, 'i1'))
  })

  it('on the first save, an answer that counted in the undivided project can stop counting', () => {
    const effects = plan(UNDIVIDED, to(gives(ALI, 'i1', 'i2', 'i3')), [...answers(ALI, 'i1'), ...answers(MEI, 'i1')])
    expect(effects.stopCounting).toEqual(gives(MEI, 'i1'))
    expect(effects.countAgain).toEqual([])
  })

  it('stops counting the answers of an item that is switched off, and counts them again when it is on', () => {
    const all = gives(ALI, 'i1', 'i2', 'i3')
    expect(plan(divided(all), to(all, { off: ['i1'] }), answers(ALI, 'i1')).stopCounting).toEqual(gives(ALI, 'i1'))
    const off = [item('i1', { on: false }), item('i2')]
    expect(plan(divided(all), to(all, { on: ['i1'] }), answers(ALI, 'i1'), off).countAgain).toEqual(gives(ALI, 'i1'))
  })

  it("says nothing of the AI's answers", () => {
    expect(plan(UNDIVIDED, to(gives(ALI, 'i1', 'i2', 'i3')), byAi('i1')).stopCounting).toEqual([])
  })

  it('reopens a submitted part that gets an unanswered item', () => {
    const work = divided([...gives(ALI, 'i1'), ...gives(MEI, 'i2')], [ALI, MEI])
    const effects = plan(work, to([...gives(ALI, 'i1', 'i3'), ...gives(MEI, 'i2')]), [...answers(ALI, 'i1'), ...answers(MEI, 'i2')])
    expect(effects.reopen).toEqual([ALI])
  })

  it('does not reopen one that loses an item, or that gets one it has answered', () => {
    const rows = answers(ALI, 'i1', 'i2')
    expect(plan(divided(gives(ALI, 'i1', 'i2'), [ALI]), to(gives(ALI, 'i1')), rows).reopen).toEqual([])
    expect(plan(divided(gives(ALI, 'i1'), [ALI]), to(gives(ALI, 'i1', 'i2')), rows).reopen).toEqual([])
  })

  it('reopens a part when an unanswered item of it is switched on', () => {
    const items = [item('i1'), item('i2', { on: false })]
    const all = gives(ALI, 'i1', 'i2')
    expect(plan(divided(all, [ALI]), to(all), answers(ALI, 'i1'), items).reopen).toEqual([])
    expect(plan(divided(all, [ALI]), to(all, { on: ['i2'] }), answers(ALI, 'i1'), items).reopen).toEqual([ALI])
  })

  it('asks to look again at a settled item that gets another auditor, and not at one that loses one', () => {
    const both = [...gives(ALI, 'i1', 'i2'), ...gives(MEI, 'i1')]
    expect(plan(divided(gives(ALI, 'i1', 'i2')), to(both)).lookAgain).toEqual(['i1'])
    expect(plan(divided(gives(ALI, 'i1', 'i2')), to(both), [], ITEMS, ['i2']).lookAgain).toEqual([])
    expect(plan(divided(both), to(gives(ALI, 'i1', 'i2'))).lookAgain).toEqual([])
  })

  it('asks for no second look on the first save: everyone was on every item', () => {
    expect(plan(UNDIVIDED, to(gives(ALI, 'i1', 'i2', 'i3'))).lookAgain).toEqual([])
  })

  it('lists the items that are on and that nobody does', () => {
    expect(plan(divided([]), to(gives(ALI, 'i1'), { off: ['i2'] })).unassigned).toEqual(['i3'])
  })
})

describe('assigneesForNewItem', () => {
  const section = [item('i1'), item('i2')]

  it('gives those who do every other item of the section', () => {
    expect(assigneesForNewItem(divided([...gives(ALI, 'i1', 'i2'), ...gives(MEI, 'i1')]), section)).toEqual([ALI])
    expect(assigneesForNewItem(divided([...gives(ALI, 'i1', 'i2'), ...gives(MEI, 'i1', 'i2')]), section)).toEqual([ALI, MEI])
  })

  it('gives nobody when the section is split', () => {
    expect(assigneesForNewItem(divided([...gives(ALI, 'i1'), ...gives(MEI, 'i2')]), section)).toEqual([])
  })

  it('leaves switched-off items out of it', () => {
    expect(assigneesForNewItem(divided(gives(ALI, 'i1')), [item('i1'), item('i2', { on: false })])).toEqual([ALI])
  })

  it('gives nobody when the section has no other item that is on', () => {
    expect(assigneesForNewItem(divided(gives(ALI, 'i1')), [])).toEqual([])
    expect(assigneesForNewItem(divided(gives(ALI, 'i1')), [item('i1', { on: false })])).toEqual([])
  })

  it('gives nobody in an undivided project', () => {
    expect(assigneesForNewItem(UNDIVIDED, section)).toEqual([])
  })
})
