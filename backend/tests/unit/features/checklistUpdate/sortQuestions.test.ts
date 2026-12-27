import { describe, expect, it } from 'vitest'
import { createFollower } from '../../../../src/features/checklistUpdate/follow.js'
import { createTextIndex, locateQuestions } from '../../../../src/features/checklistUpdate/places.js'
import { sortQuestions } from '../../../../src/features/checklistUpdate/sortQuestions.js'
import type { VersionItem } from '../../../../src/features/guidelineTracking/checklistVersionRepository.js'
import { changesOf, documentOf, question } from '../../../helpers/updateDocs.js'

const INTRO = 'This code explains what online services do to keep children safe.'
const REPORT = '4.1 Services must give children a simple way to report harmful content to the service.'
const KEEP = '4.2 Services must keep a record of each report for at least 12 months after it was made.'
const TELL = '4.3 Services must tell the child within two days what happened with the report.'

async function sort(items: VersionItem[], before: string[], after: string[] | string[][]) {
  const [old, now] = [await documentOf(before), await documentOf(...(Array.isArray(after[0]) ? after as string[][] : [after as string[]]))]
  const [a, b] = [createTextIndex(old), createTextIndex(now)]
  const changes = await changesOf(old, now)
  return sortQuestions({ items, before: locateQuestions(items, a), changes, follower: createFollower(a, b, changes) })
}
const locate = async (item: VersionItem, ...lines: string[]) => locateQuestions([item], createTextIndex(await documentOf(lines))).get(item.itemId)

describe('finding the clause of a question', () => {
  it('finds a quote word for word, whatever its punctuation, capitals and headings', async () => {
    const item = question('a', 'Is there a way to report?', 'REPORTING -> Report button\nservices must give children a simple way, to report harmful content')
    expect(await locate(item, INTRO, REPORT, KEEP)).toMatchObject({ how: 'quote', clause: '4.1', page: 1, text: REPORT })
  })

  it('finds a quote that differs in a few words', async () => {
    const item = question('a', 'Are reports kept?', 'Services must keep a full record of each report for at least 12 months after it was made')
    expect(await locate(item, INTRO, REPORT, KEEP)).toMatchObject({ how: 'alike', clause: '4.2' })
  })

  it('finds a quote that only names a passage by its printed number', async () => {
    const example = question('b', 'Is the account closed without a maze?', 'Example 12 – Privacy maze')
    expect(await locate(example, INTRO, 'Example 12. The user has to open six menus before the account can be closed.')).toMatchObject({ how: 'number' })
    const two = question('d', 'Is closing free of a maze?', 'Examples 12 & 13')
    expect(await locate(two, INTRO, 'Example 12. The user has to open six menus before the closing page of this maze.')).toMatchObject({ how: 'number' })
    const clause = question('c', 'Are reports recorded for a while?', null, { reference: '4.2' })
    expect(await locate(clause, INTRO, REPORT, KEEP)).toMatchObject({ how: 'number', clause: '4.2' })
  })

  it('does not take a number that the checklist made up for a clause', async () => {
    const item = question('a', 'Do popups about phone numbers stay away?', 'N/A\nN/A', { reference: '4.2' })
    expect(await locate(item, INTRO, REPORT, KEEP)).toBeUndefined()
  })

  it.each([null, '', 'N/A\nN/A', 'Something this document never says in any of its many rules'])('says nothing when nothing fits: %s', async (quote) => {
    expect(await locate(question('a', 'Is it dark?', quote), INTRO, REPORT)).toBeUndefined()
  })
})

describe('what needs no AI', () => {
  const report = question('r', 'Can a child report?', 'Services must give children a simple way to report harmful content to the service.', { reference: '4.1' })
  const keep = question('k', 'Are reports kept?', 'Services must keep a record of each report for at least 12 months after it was made.', { reference: '4.2' })
  const statuses = (result: Awaited<ReturnType<typeof sort>>) => result.settled.map((s) => [s.item.itemId, s.status, s.reference])

  it('leaves a question alone when its clause is the same, at the same place', async () => {
    const result = await sort([report], [REPORT, KEEP], [REPORT, KEEP.replace('12', '24')])
    expect(statuses(result)).toEqual([['r', 'same', '4.1']])
    expect(result.toJudge).toEqual([])
  })

  it('updates the number when the clause moved or was renumbered', async () => {
    const added = '4.1 Services must have a policy about reports that every user can read.'
    const result = await sort([report, keep], [REPORT, KEEP], [added, REPORT.replace('4.1', '4.2'), KEEP.replace('4.2', '4.3')])
    expect(statuses(result)).toEqual([['r', 'clause_updated', '4.2'], ['k', 'clause_updated', '4.3']])
  })

  it('counts a new page as an updated clause, and keeps a reference that was never the printed one', async () => {
    const result = await sort([{ ...report, reference: 'Reporting' }], [INTRO, REPORT], [[INTRO], [REPORT]])
    expect(result.settled[0]).toMatchObject({ status: 'clause_updated', reference: 'Reporting', page: 2 })
  })

  it.each([
    ['a "not" was added', KEEP, KEEP.replace('must keep', 'must not keep')],
    ['a number changed', KEEP, KEEP.replace('12', '24')],
    ['"must" became "may"', KEEP, KEEP.replace('must', 'may')],
    ['the sentence was gone', KEEP, TELL],
  ])('gives Claude the question when %s', async (_, before, after) => {
    const result = await sort([keep], [REPORT, before], [REPORT, after])
    expect(result.settled).toEqual([])
    expect(result.toJudge).toEqual([expect.objectContaining({ item: keep, before: expect.objectContaining({ clause: '4.2' }), changeIds: expect.arrayContaining([expect.any(Number)]) })])
  })

  it('looks at the whole sentence, also when only a part of it is quoted', async () => {
    const part = question('p', 'Are records kept?', 'keep a record of each report for at least 12 months')
    expect((await sort([part], [KEEP], [KEEP.replace('after it was made', 'unless the child asks for its removal')])).toJudge).toHaveLength(1)
  })

  it('handles two questions on one clause', async () => {
    const other = question('k2', 'Is the record complete?', keep.verbatimClauseText, { reference: '4.2' })
    const result = await sort([keep, other], [KEEP], [KEEP.replace('12', '24')])
    expect(result.toJudge.map((q) => q.item.itemId)).toEqual(['k', 'k2'])
    expect(result.toJudge[0].changeIds).toEqual(result.toJudge[1].changeIds)
  })

  it('has nothing for Claude about questions when no wording changed', async () => {
    const lost = question('x', 'Is it kind?', null)
    const result = await sort([report, lost], [REPORT, KEEP], [REPORT, KEEP])
    expect(result.toJudge).toEqual([])
    expect(result.settled.map((s) => s.status)).toEqual(['same', 'same'])
  })

  it('leaves a question whose clause was not found to the look at all changes', async () => {
    const lost = question('x', 'Is it kind?', null)
    const result = await sort([lost], [REPORT, KEEP], [REPORT, KEEP.replace('12', '24')])
    expect(result.notFound).toEqual(['x'])
  })
})
