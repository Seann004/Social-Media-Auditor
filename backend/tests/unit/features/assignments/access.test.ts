import { describe, expect, it } from 'vitest'
import { NotAssignedError, PartSubmittedError, checkMayAnswer } from '../../../../src/features/assignments/access.js'
import { ALI, MEI, UNDIVIDED, divided, gives } from './kit.js'

describe('checkMayAnswer', () => {
  it('lets anyone answer anything in an undivided project', () => {
    expect(() => checkMayAnswer(UNDIVIDED, 'i1', ALI)).not.toThrow()
  })

  it('lets an auditor answer their own item', () => {
    expect(() => checkMayAnswer(divided(gives(ALI, 'i1'), [MEI]), 'i1', ALI)).not.toThrow()
  })

  it("refuses another auditor's item", () => {
    const refused = () => checkMayAnswer(divided(gives(ALI, 'i1')), 'i1', MEI)
    expect(refused).toThrow(NotAssignedError)
    expect(refused).toThrow('This item is not assigned to you any more.')
  })

  it('refuses an own item once the part is submitted', () => {
    const refused = () => checkMayAnswer(divided(gives(ALI, 'i1'), [ALI]), 'i1', ALI)
    expect(refused).toThrow(PartSubmittedError)
    expect(refused).toThrow('You have submitted your part. Ask the head auditor to send it back.')
  })

  it('says an item is not theirs, also when their part is submitted', () => {
    expect(() => checkMayAnswer(divided(gives(ALI, 'i1'), [MEI]), 'i1', MEI)).toThrow(NotAssignedError)
  })
})
