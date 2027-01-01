import { describe, expect, it } from 'vitest'
import { countedAnswers, hideOthersAnswers, itemsFor } from '../../../../src/features/assignments/counting.js'
import { ALI, HEAD, MEI, UNDIVIDED, answers, byAi, divided, gives } from './kit.js'

describe('countedAnswers', () => {
  const rows = [...answers(ALI, 'i1', 'i2'), ...answers(MEI, 'i1'), ...byAi('i3')]

  it('counts every answer in an undivided project', () => {
    expect(countedAnswers(rows, UNDIVIDED)).toEqual(rows)
  })

  it('counts only answers of assigned auditors in a divided one', () => {
    expect(countedAnswers(rows, divided([...gives(ALI, 'i1'), ...gives(MEI, 'i2')]))).toEqual(answers(ALI, 'i1'))
  })

  it("never counts the AI's, also when its holder is assigned", () => {
    expect(countedAnswers(rows, divided(gives(HEAD, 'i3')))).toEqual([])
  })

  it('counts an answer again once the item is given back', () => {
    expect(countedAnswers(rows, divided([]))).toEqual([])
    expect(countedAnswers(rows, divided(gives(ALI, 'i2')))).toEqual(answers(ALI, 'i2'))
  })
})

describe('itemsFor', () => {
  it('has no limit in an undivided project', () => {
    expect(itemsFor(UNDIVIDED, ALI)).toBeNull()
  })

  it("gives the auditor's own items in a divided one, or none", () => {
    const work = divided([...gives(ALI, 'i1', 'i2'), ...gives(MEI, 'i2')])
    expect(itemsFor(work, MEI)).toEqual(new Set(['i2']))
    expect(itemsFor(work, 'nobody')).toEqual(new Set())
  })
})

describe('hideOthersAnswers', () => {
  const work = divided([...gives(ALI, 'i1', 'i4'), ...gives(MEI, 'i1')])
  const rows = [...answers(ALI, 'i1'), ...answers(MEI, 'i1'), ...byAi('i4')]
  const ali = { userId: ALI, isHead: false }

  it.each(['not_submitted', 'pending_review', 'rejected'])("leaves another auditor's answer out while the project is %s", (status) => {
    expect(hideOthersAnswers(rows, ali, work, status)).toEqual([...answers(ALI, 'i1'), ...byAi('i4')])
  })

  it('shows every answer after approval', () => {
    expect(hideOthersAnswers(rows, ali, work, 'approved')).toEqual(rows)
  })

  it('always shows the head auditor everything', () => {
    expect(hideOthersAnswers(rows, { userId: HEAD, isHead: true }, work, 'not_submitted')).toEqual(rows)
  })

  it('changes nothing in an undivided project', () => {
    expect(hideOthersAnswers(rows, ali, UNDIVIDED, 'not_submitted')).toEqual(rows)
  })

  it("leaves out an AI answer on an item that isn't the auditor's", () => {
    expect(hideOthersAnswers(rows, { userId: MEI, isHead: false }, work, 'not_submitted')).toEqual(answers(MEI, 'i1'))
  })
})
