import { describe, expect, it } from 'vitest'
import { affectedItems, type LibraryItem } from '../../../../src/features/guidelineTracking/itemMatch.js'
import { draftSuggestions, type JudgedChange } from '../../../../src/features/guidelineTracking/suggest.js'

const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  itemId: 'i-1', itemDescription: 'Does the service remove reported content within 48 hours?', category: 'Reporting', severity: 'critical',
  reference: '4.2', itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: 'Reporting -> Removal time\nServices should remove reported content within 48 hours of the report.', ...over,
})
const OLD = 'Services should remove reported content within 48 hours of the report.'
const NEW = 'Services must remove reported content within 24 hours of the report.'
const change = (over: Partial<JudgedChange> = {}): JudgedChange => ({
  id: 0, type: 'modified', clause: '9.9',
  before: OLD, after: NEW,
  parts: [{ op: 'same', text: 'Services' }, { op: 'removed', text: 'should' }, { op: 'added', text: 'must' }, { op: 'same', text: 'remove reported content within' }, { op: 'removed', text: '48' }, { op: 'added', text: '24' }, { op: 'same', text: 'hours of the report.' }],
  meaning: { direction: 'stricter', reason: 'Stricter.', by: 'rules' }, ...over,
})
const removed = (text: string, clause: string | null = null) => change({ type: 'removed', clause, before: text, after: null, parts: [{ op: 'removed', text }], meaning: { direction: 'looser', reason: 'Gone.', by: 'rules' } })
const added = (text: string, over: Partial<JudgedChange> = {}) => change({ type: 'added', before: null, after: text, parts: [{ op: 'added', text }], meaning: { direction: 'stricter', reason: 'New.', by: 'rules' }, ...over })

describe('affectedItems', () => {
  it('finds an item by the words of its clause, however it is laid out', () => {
    const wrapped = item({ verbatimClauseText: 'Removal -> Time\nServices should  remove reported\ncontent within 48 hours of the report.' })
    expect(affectedItems([change()], [wrapped, item({ itemId: 'i-2', verbatimClauseText: 'Accounts\nAccounts of children are private by default.' })])).toEqual([{ item: wrapped, changes: [change()] }])
  })
  it('finds an item that quotes a part of a long changed sentence, or a paragraph with the sentence in it', () => {
    const long = change({ before: `Where a user reports a problem, ${OLD.toLowerCase()} and tell the user what was done about it afterwards.` })
    expect(affectedItems([long], [item({ verbatimClauseText: OLD })])).toHaveLength(1)
    expect(affectedItems([change()], [item({ verbatimClauseText: `Users can report anything they see. ${OLD} A record is kept of every report.` })])).toHaveLength(1)
  })
  it('uses the clause number only when the subject is the same too', () => {
    const bare = item({ verbatimClauseText: null, reference: '4.2' })
    expect(affectedItems([change({ clause: '4.2' })], [bare])).toHaveLength(1)
    expect(affectedItems([change({ clause: '4.3' })], [bare])).toHaveLength(0)
    expect(affectedItems([change({ clause: '4.2' })], [item({ verbatimClauseText: null, itemDescription: 'Are adverts labelled as adverts for young people?' })])).toHaveLength(0)
  })
  it('leaves out moves, changes without a new meaning, and items that already have the new text', () => {
    expect(affectedItems([change({ type: 'moved' })], [item()])).toEqual([])
    expect(affectedItems([change({ meaning: { direction: 'same', reason: '', by: 'rules' } })], [item()])).toEqual([])
    expect(affectedItems([change()], [item({ verbatimClauseText: NEW })])).toEqual([])
  })
})

describe('draftSuggestions', () => {
  it('puts the new text in the clause and the new number in the question', () => {
    const [draft] = draftSuggestions([change()], [item()])
    expect(draft).toMatchObject({
      kind: 'edit', itemId: 'i-1', reference: '4.2', category: 'Reporting', severity: 'critical', writtenBy: 'rules',
      oldQuestion: 'Does the service remove reported content within 48 hours?',
      question: 'Does the service remove reported content within 24 hours?',
      clauseText: `Reporting -> Removal time\n${NEW}`,
      changes: [expect.objectContaining({ clause: '9.9', before: OLD, after: NEW, direction: 'stricter', reason: 'Stricter.' })],
    })
  })
  it('joins several changes of one item in one suggestion', () => {
    const second = change({ id: 1, before: 'A record of the report is kept for 30 days.', after: 'A record of the report is kept for 90 days.', parts: [{ op: 'same', text: 'A record of the report is kept for' }, { op: 'removed', text: '30' }, { op: 'added', text: '90' }, { op: 'same', text: 'days.' }] })
    const drafts = draftSuggestions([change(), second], [item({ verbatimClauseText: `${OLD} A record of the report is kept for 30 days.` })])
    expect(drafts).toHaveLength(1)
    expect(drafts[0].clauseText).toBe(`${NEW} A record of the report is kept for 90 days.`)
    expect(drafts[0].changes).toHaveLength(2)
  })
  it('suggests to remove an item whose clause is gone, and to edit one that lost only a part', () => {
    expect(draftSuggestions([removed(OLD)], [item()])[0]).toMatchObject({ kind: 'remove', question: null, clauseText: null })
    const rest = 'A record of every report is kept for one year by the service.'
    expect(draftSuggestions([removed(OLD)], [item({ verbatimClauseText: `${OLD} ${rest}` })])[0]).toMatchObject({ kind: 'edit', clauseText: rest })
  })
  it('suggests a new item for a new requirement, in the category of its neighbours', () => {
    const [draft] = draftSuggestions([added('Services must publish a yearly report on safety.', { clause: '4.5' })], [item(), item({ itemId: 'i-3', category: 'Accounts', reference: '1.1' })])
    expect(draft).toMatchObject({ kind: 'add', itemId: null, reference: '4.5', category: 'Reporting', severity: 'major', clauseText: 'Services must publish a yearly report on safety.' })
    expect(draft.question).toMatch(/Services must publish a yearly report on safety/)
  })
  it('suggests no item for new text that asks nothing, or that an item already covers', () => {
    expect(draftSuggestions([added('This part explains the terms used.', { meaning: null })], [item()])).toEqual([])
    expect(draftSuggestions([added(OLD)], [item()])).toEqual([])
  })
  it('suggests nothing for a practice that the checklist has under its name', () => {
    const practice = added('Self-explanatory URL: pages about privacy should use a web address that says what they show.')
    const named = (clause: string) => [item({ verbatimClauseText: clause })]
    expect(draftSuggestions([practice], named("Best Practices: 'Self-explanatory URL'."))).toEqual([])
    expect(draftSuggestions([practice], named('Best Practices: “Self-Explanatory  URL”'))).toEqual([])
    expect(draftSuggestions([practice], named("Best Practices: 'Shortcuts'."))).toHaveLength(1)
  })
  it('suggests a requirement once when the document says it twice', () => {
    const text = 'Services must publish a yearly report on safety.'
    const drafts = draftSuggestions([added(text, { clause: '4.5' }), added(`(a) ${text}`, { id: 1, clause: 'Annex' })], [item()])
    expect(drafts.map((d) => d.reference)).toEqual(['4.5'])
  })
  it('keeps the clause number of the document out of the checklist text', () => {
    const numbered = change({ before: `4.2 ${OLD}`, after: `4.2 ${NEW}` })
    expect(draftSuggestions([numbered], [item({ verbatimClauseText: OLD })])[0].clauseText).toBe(NEW)
    expect(draftSuggestions([added('(b) Services must publish a yearly report.')], [])[0].clauseText).toBe('Services must publish a yearly report.')
    expect(draftSuggestions([added('24 hours is the longest a removal must take.')], [])[0].clauseText).toBe('24 hours is the longest a removal must take.')
  })
  it('does not swap short common words in the question', () => {
    const [draft] = draftSuggestions([change({ parts: [{ op: 'removed', text: 'the' }, { op: 'added', text: 'each' }] })], [item()])
    expect(draft.question).toBe(draft.oldQuestion)
  })

  describe('when the item quotes the document loosely', () => {
    const AGE_OLD = 'The service must check the age of users every 12 months.'
    const AGE_NEW = 'The service must check the age of users every 6 months.'
    it('never overwrites the text of a neighbour with the same clause number', () => {
      const clause = 'Records about the age of users are encrypted when the service stores them.'
      const drafts = draftSuggestions([change({ clause: '4.2', before: AGE_OLD, after: AGE_NEW })], [item({ verbatimClauseText: clause, itemDescription: 'Are age records encrypted?' })])
      expect(drafts.every((d) => d.clauseText === clause)).toBe(true)
    })
    it('replaces only the sentence that changed', () => {
      const [first, rest] = ['Before they sign up, services should ask users for their age.', 'The answer is not shared. Parents can ask for a copy.']
      const [draft] = draftSuggestions([change({ before: 'Before they sign-up, services should ask all users for their age.', after: 'Before they sign-up, services must ask all users for their age.' })], [item({ verbatimClauseText: `Accounts -> Age\n${first} ${rest}` })])
      expect(draft.clauseText).toBe(`Accounts -> Age\nBefore they sign-up, services must ask all users for their age. ${rest}`)
    })
    it('keeps an item that still has a part standing', () => {
      const stands = 'A record of every report is kept for one year by the service.'
      const other = 'Moderators of the service should be trained to handle reported content with care.'
      const drafts = draftSuggestions([removed(OLD), removed(other)], [item({ verbatimClauseText: `${OLD.replace('Services should', 'Each service should')} ${stands}` })])
      expect(drafts).toEqual([expect.objectContaining({ kind: 'edit', clauseText: stands })])
    })
    it('never suggests to remove an item that has no clause text to compare', () => {
      const [draft] = draftSuggestions([removed(OLD, '4.2')], [item({ verbatimClauseText: null })])
      expect(draft).toMatchObject({ kind: 'edit', question: 'Does the service remove reported content within 48 hours?', clauseText: null })
    })
  })
})
