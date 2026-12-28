import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { textKey } from '../../../../../src/features/guidelineTracking/changeLine'
import UpdateReview from '../../../../../src/features/guidelineTracking/components/UpdateReview'
import type { ChangeOutcome, ChecklistDraft, ChecklistUpdateJob, QuestionDecision } from '../../../../../src/features/guidelineTracking/types'
import { decision, evidence, question, updateJob } from '../sample'

const CHANGED = decision('a', 'changed', { was: question('a', 'Is age checked?'), now: question('a', 'Is age checked before sign-up?', { severity: 'critical' }), reason: 'The guideline now asks for this before sign-up.', changes: [evidence(1)] })
const NEW = decision('n', 'new', { was: null, now: question('n', 'Is there a report button?'), reason: 'A new duty.', changes: [evidence(2, { before: null, pageBefore: null })] })
const REMOVE = decision('r', 'remove', { was: question('r', 'Are logs printed?'), now: null, reason: 'The clause is gone.', changes: [evidence(3, { after: null, pageAfter: null })], decision: 'waiting' })
const CLAUSE = decision('c', 'clause_updated', { was: question('c', 'Is data kept safe?', { reference: '2.1' }), now: question('c', 'Is data kept safe?', { reference: '2.3' }) })
const SAME = decision('s', 'same', { was: question('s', 'Is there a contact?'), now: question('s', 'Is there a contact?') })
const ALL = [CHANGED, NEW, REMOVE, CLAUSE, SAME]

const draftOf = (questions: readonly QuestionDecision[]): ChecklistDraft => ({
  current: '1.0', next: '2.0', removed: [], categories: ['Age'], changes: { added: 1, edited: 2, removed: 0 }, hasChanges: true,
  items: questions.flatMap((q) => (q.now ?? q.was ? [{ ...(q.now ?? q.was)!, status: 'same' as const }] : [])),
})

function open(questions: readonly QuestionDecision[] = ALL, { outcomes = [], draft = draftOf(questions), job = {} }: { outcomes?: ChangeOutcome[]; draft?: ChecklistDraft; job?: Partial<ChecklistUpdateJob> } = {}) {
  const on = { onAdd: vi.fn(), onEdit: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onRemove: vi.fn(), onDecide: vi.fn() }
  render(
    <MemoryRouter>
      <UpdateReview guidelineId="G1" draft={draft} busy={false} {...on}
        job={updateJob({ status: 'review', costUsd: 0.9, finishedAt: '2026-12-28T09:10:00Z', result: { questions: [...questions], outcomes }, usage: { r: { links: 2, audits: 1 } }, ...job })} />
    </MemoryRouter>,
  )
  return { ...on, user: userEvent.setup() }
}

const names = () => within(screen.getByRole('list', { name: 'Questions' })).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))
const card = (name: string) => within(screen.getByRole('listitem', { name }))
const show = (user: ReturnType<typeof userEvent.setup>, filter: RegExp) => user.click(screen.getByRole('button', { name: filter }))

describe('UpdateReview', () => {
  it('says what was compared, when and for how much, and starts with the changed questions', () => {
    open()
    expect(screen.getByText(/From version 1 to version 2 · 28 Dec 2026 · \$0\.90/)).toBeInTheDocument()
    const filters = within(screen.getByRole('group', { name: 'Which questions' })).getAllByRole('button')
    expect(filters.map((b) => b.textContent)).toEqual(['All 5', 'Changed 1', 'New 1', 'Remove? 1', 'Clause updated 1', 'Same 1'])
    expect(screen.getByRole('button', { name: 'Changed 1' })).toHaveAttribute('aria-pressed', 'true')
    expect(names()).toEqual(['Is age checked before sign-up?'])
  })

  it.each([
    [/^All/, ['Is age checked before sign-up?', 'Is there a report button?', 'Are logs printed?', 'Is data kept safe?', 'Is there a contact?']],
    [/^New/, ['Is there a report button?']], [/^Remove/, ['Are logs printed?']], [/^Clause/, ['Is data kept safe?']], [/^Same/, ['Is there a contact?']],
  ])('shows the questions of the filter %s', async (filter, expected) => {
    const { user } = open()
    await show(user, filter)
    expect(names()).toEqual(expected)
  })

  it('starts with the first filter that has questions', () => {
    open([NEW, SAME])
    expect(screen.getByRole('button', { name: 'New 1' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows was, now, why, the guideline text with its pages, and the way to it', () => {
    open()
    const changed = card('Is age checked before sign-up?')
    expect(changed.getByText('Is age checked?')).toBeInTheDocument()
    expect(changed.getByText('Is age checked before sign-up?')).toBeInTheDocument()
    expect(changed.getByText('The guideline now asks for this before sign-up.')).toBeInTheDocument()
    expect(changed.getByText('Major → Critical')).toBeInTheDocument()
    expect(changed.getByText('Old text 1')).toBeInTheDocument()
    expect(changed.getByText('New text 1')).toBeInTheDocument()
    expect(changed.getByText('page 14 → page 17')).toBeInTheDocument()
    const link = changed.getByRole('link', { name: /Show in the guideline/ })
    expect(link).toHaveAttribute('href', `/guidelines/G1/compare?from=v1&to=v2&change=${textKey('Old text 1', 'New text 1')}&page=17`)
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('has no link when one of the PDFs is deleted', () => {
    open([CHANGED], { job: { from: { id: null, versionNo: 1, label: null } } })
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows which clause number changed', async () => {
    const { user } = open()
    await show(user, /^Clause/)
    expect(card('Is data kept safe?').getByText('2.1 → 2.3')).toBeInTheDocument()
  })

  it('shows every field that changed, and the help and answers of a new question', async () => {
    const was = question('a', 'Is age checked?', { itemName: 'Age', helpText: 'Ask for the log.', answerOptions: 'Yes/No', verbatimClauseText: 'Services check age.' })
    const now = { ...was, itemName: 'Age check', helpText: 'Look at the sign-up screen.', answerOptions: 'Yes/No/Partly', verbatimClauseText: 'Services check age before sign-up.' }
    const { user } = open([decision('a', 'changed', { was, now }), decision('n', 'new', { was: null, now: question('n', 'Is there a report button?', { helpText: 'Open a post.', answerOptions: 'Yes/No' }) })])
    const changed = card('Is age checked?')
    for (const text of ['Age → Age check', 'Ask for the log.', 'Look at the sign-up screen.', 'Yes/No → Yes/No/Partly', 'Services check age.', 'Services check age before sign-up.']) expect(changed.getByText(text)).toBeInTheDocument()
    await show(user, /^New/)
    expect(card('Is there a report button?').getByText('Open a post.')).toBeInTheDocument()
    expect(card('Is there a report button?').getByText('Yes/No')).toBeInTheDocument()
  })

  it('marks what Claude did not judge, with a filter of its own', async () => {
    const { user } = open([CHANGED, { ...SAME, notJudged: true, reason: 'Claude gave no clear answer.' }])
    await show(user, /^Not judged 1/)
    expect(names()).toEqual(['Is there a contact?'])
    expect(card('Is there a contact?').getByText('Not judged')).toBeInTheDocument()
  })

  it('asks first when an undo loses your own edit, or ends the review', async () => {
    const mine = draftOf([CHANGED, NEW])
    const { user, onUndo } = open([CHANGED, NEW], { draft: { ...mine, items: mine.items.map((i) => (i.itemId === 'a' ? { ...i, itemDescription: 'My words?' } : i)) } })
    await user.click(card('My words?').getByRole('button', { name: 'Undo' }))
    expect(onUndo).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent(/your own edit/i)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Undo the change' }))
    expect(onUndo).toHaveBeenCalledWith('a')
  })

  it('asks first when it is the last change', async () => {
    const { user, onUndo } = open([CHANGED, SAME])
    await user.click(card('Is age checked before sign-up?').getByRole('button', { name: 'Undo' }))
    expect(onUndo).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent(/last change/i)
  })

  it('removes a question you added yourself', async () => {
    const draft = draftOf(ALL)
    const { user, onRemove } = open(ALL, { draft: { ...draft, items: [...draft.items, { ...question('own', 'My own question?'), status: 'added' }] } })
    await show(user, /^All/)
    await user.click(card('My own question?').getByRole('button', { name: 'Remove' }))
    expect(onRemove).toHaveBeenCalledWith('own')
  })

  it('edits, and undoes', async () => {
    const { user, onEdit, onUndo } = open()
    const changed = card('Is age checked before sign-up?')
    await user.click(changed.getByRole('button', { name: 'Edit' }))
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'a', itemDescription: 'Is age checked before sign-up?' }))
    await user.click(changed.getByRole('button', { name: 'Undo' }))
    expect(onUndo).toHaveBeenCalledWith('a')
  })

  it('shows your own words after an edit', () => {
    const draft = draftOf(ALL)
    open(ALL, { draft: { ...draft, items: draft.items.map((i) => (i.itemId === 'a' ? { ...i, itemDescription: 'My words?' } : i)) } })
    const mine = card('My words?')
    expect(mine.getByText('Edited by you')).toBeInTheDocument()
    expect(mine.queryByText('Is age checked before sign-up?')).not.toBeInTheDocument()
  })

  it('shows an undone change as undone, and can use it again', async () => {
    const undone = { ...CHANGED, decision: 'undone' as const }
    const { user, onRedo } = open([undone], { draft: draftOf([{ ...undone, now: undone.was }]) })
    const back = card('Is age checked?')
    expect(back.getByText('Undone')).toBeInTheDocument()
    expect(back.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    await user.click(back.getByRole('button', { name: 'Use it again' }))
    expect(onRedo).toHaveBeenCalledWith('a')
  })

  it('shows what hangs on a question before it is removed, and lets you change your mind', async () => {
    const { user, onDecide } = open()
    await show(user, /^Remove/)
    const gone = card('Are logs printed?')
    expect(gone.getByText('The clause is gone.')).toBeInTheDocument()
    expect(gone.getByText(/2 links, used in 1 audit/)).toBeInTheDocument()
    await user.click(gone.getByRole('button', { name: 'Remove' }))
    expect(onDecide).toHaveBeenLastCalledWith('r', 'remove')
    await user.click(gone.getByRole('button', { name: 'Keep' }))
    expect(onDecide).toHaveBeenLastCalledWith('r', 'keep')
  })

  it.each([['removed', 'Removed', 'Keep', 'Remove'], ['kept', 'Kept', 'Remove', 'Keep']] as const)('shows a suggestion that was %s, with the other choice left', (done, badge, left, gone) => {
    open([{ ...REMOVE, decision: done }])
    const one = card('Are logs printed?')
    expect(one.getByText(badge)).toBeInTheDocument()
    expect(one.getByRole('button', { name: left })).toBeInTheDocument()
    expect(one.queryByRole('button', { name: gone })).not.toBeInTheDocument()
  })

  it('shows fifty at a time', async () => {
    const many = Array.from({ length: 60 }, (_, i) => decision(`m${i}`, 'new', { was: null, now: question(`m${i}`, `Question ${i}?`) }))
    const { user } = open(many)
    expect(names()).toHaveLength(50)
    await user.click(screen.getByRole('button', { name: 'Show 10 more' }))
    expect(names()).toHaveLength(60)
  })

  it('lists the guideline changes that led to no question, the ones not judged first', async () => {
    const outcome = (id: number, over: Partial<ChangeOutcome>): ChangeOutcome => ({ change: evidence(id), outcome: 'wording', reason: null, itemIds: [], ...over })
    const { user } = open(ALL, { outcomes: [
      outcome(1, { outcome: 'changes_question', itemIds: ['a'] }), outcome(7, { reason: 'Only a comma.' }), outcome(8, { outcome: 'not_judged', itemIds: ['c'] }), outcome(9, { outcome: 'covered', reason: 'Asked already.', itemIds: ['s'] }),
    ] })
    expect(screen.getByText(/1 of them was not judged/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '3 guideline changes without a question' }))
    const rows = within(screen.getByRole('list', { name: 'Guideline changes without a question' })).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('Not judged')
    expect(rows[0]).toHaveTextContent('Is data kept safe?')
    expect(rows[1]).toHaveTextContent('Only the wording')
    expect(rows[1]).toHaveTextContent('Only a comma.')
    expect(rows[2]).toHaveTextContent('Covered already')
    expect(rows[2]).toHaveTextContent('Is there a contact?')
  })

  it('shows a created checklist with the guideline text behind each question', () => {
    open([decision('n', 'new', { was: null, now: question('n', 'Is there a report button?', { reference: '4.1', verbatimClauseText: 'Services must have a report button.' }) })], { job: { kind: 'create', from: null } })
    expect(screen.getByText(/Made from version 2/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Review the new checklist' })).toBeInTheDocument()
    expect(card('Is there a report button?').getByText('Services must have a report button.')).toBeInTheDocument()
  })

  it('keeps the questions you add yourself in view', async () => {
    const draft = draftOf(ALL)
    const { user, onAdd } = open(ALL, { draft: { ...draft, items: [...draft.items, { ...question('own', 'My own question?'), status: 'added' }] } })
    await user.click(screen.getByRole('button', { name: 'Add question' }))
    expect(onAdd).toHaveBeenCalled()
    await show(user, /^All 6/)
    expect(card('My own question?').getByText('Added by you')).toBeInTheDocument()
  })
})
