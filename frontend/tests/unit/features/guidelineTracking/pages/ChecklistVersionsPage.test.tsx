import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchChecklistVersions: vi.fn(),
  fetchChecklistDraft: vi.fn(),
  editDraftItem: vi.fn(),
  addDraftItem: vi.fn(),
  removeDraftItem: vi.fn(),
  bringBackDraftItem: vi.fn(),
  discardDraft: vi.fn(),
  saveDraft: vi.fn(),
  fetchChecklistUpdate: vi.fn(),
  undoUpdateChange: vi.fn(),
  redoUpdateChange: vi.fn(),
  decideRemoval: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import { TrackingApiError } from '../../../../../src/features/guidelineTracking/api'
import ChecklistVersionsPage from '../../../../../src/features/guidelineTracking/pages/ChecklistVersionsPage'
import type { ChecklistDraft, ChecklistVersionList, VersionQuestion } from '../../../../../src/features/guidelineTracking/types'
import { useStore } from '../../../../../src/store/useStore'
import { decision, evidence, updateJob } from '../sample'

const api = vi.mocked(trackingApi)
const reloadLibraryGuideline = vi.fn().mockResolvedValue(undefined)

const question = (itemId: string, itemDescription: string, category = 'Age', extra: Partial<VersionQuestion> = {}): VersionQuestion => ({
  itemId, itemDescription, category, severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null, ...extra,
})

const list = (extra: Partial<ChecklistVersionList> = {}): ChecklistVersionList => ({
  versions: [
    { id: 'v12', number: '1.2', createdAt: '2026-12-20T10:00:00Z', createdBy: 'Dana Admin', basedOn: { versionNo: 1, label: 'Edition 1.0', deleted: false }, restoredFrom: null, itemCount: 2, changes: { added: 1, edited: 1, removed: 0 } },
    { id: 'v10', number: '1.0', createdAt: '2026-12-01T10:00:00Z', createdBy: null, basedOn: null, restoredFrom: null, itemCount: 1, changes: null },
  ],
  draft: null,
  next: '1.3',
  ...extra,
})

const draft = (extra: Partial<ChecklistDraft> = {}): ChecklistDraft => ({
  current: '1.2', next: '1.3',
  items: [{ ...question('a', 'Is age checked?'), status: 'same' }, { ...question('b', 'Is data minimised?', 'Data'), status: 'same' }],
  removed: [], categories: ['Age', 'Data'], changes: { added: 0, edited: 0, removed: 0 }, hasChanges: false,
  ...extra,
})

function open(role: 'admin' | 'head_auditor' = 'admin') {
  useStore.setState({
    isAuthenticated: true, authToken: 't', currentUserId: 'u1',
    users: [{ id: 'u1', name: 'Test User', role, initials: 'TU', color: '' }],
    guidelines: [{ id: 'G1', name: 'Children Code', shortName: 'CC', version: '1.2 (Excel Import)', description: '', source: '', categories: [], itemCount: 2, lastUpdated: '' }],
    reloadLibraryGuideline,
  } as never)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/guidelines/G1/checklist']}>
      <Routes><Route path="/guidelines/:id/checklist" element={<ChecklistVersionsPage />} /></Routes>
    </MemoryRouter>,
  )
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchChecklistVersions.mockResolvedValue(list())
  api.fetchChecklistDraft.mockResolvedValue(draft())
  api.fetchChecklistUpdate.mockResolvedValue({ update: null })
})

describe('ChecklistVersionsPage for a head auditor', () => {
  it('shows the current number, leaves the saved versions to the Versions page, and has nothing to change', async () => {
    open('head_auditor')
    expect(await screen.findByRole('heading', { name: 'Edit checklist' })).toBeInTheDocument()
    expect(await screen.findByText(/Children Code · the library uses v1\.2/)).toBeInTheDocument()
    expect(screen.getByText(/saved versions are listed on the/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Versions page' })).toHaveAttribute('href', '/guidelines/G1/versions')
    expect(screen.queryByRole('heading', { name: 'Saved versions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: /^Version 1\.0/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Restore|Download/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add question' })).not.toBeInTheDocument()
    expect(api.fetchChecklistDraft).not.toHaveBeenCalled()
  })

  it('shows a skeleton while loading, and a message with Try again when loading fails', async () => {
    api.fetchChecklistVersions.mockRejectedValueOnce(new TrackingApiError(0, 'Could not reach the server.')).mockResolvedValueOnce(list())
    const user = open('head_auditor')
    expect(screen.getByLabelText('Loading')).toBeInTheDocument()
    expect(await screen.findByText('Could not reach the server.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/the library uses v1\.2/)).toBeInTheDocument()
  })
})

describe('ChecklistVersionsPage for an admin', () => {
  it('shows the draft editor grouped by category, with no Restore', async () => {
    open()
    const age = await screen.findByRole('region', { name: 'Age' })
    expect(within(age).getByText('Is age checked?')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Data' })).getByText('Is data minimised?')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/saved versions are listed on the/)).not.toBeInTheDocument()
  })

  it('marks edited and added questions, and shows a removed one struck through with Bring back', async () => {
    api.fetchChecklistDraft.mockResolvedValue(draft({
      items: [{ ...question('a', 'Is age verified?'), status: 'edited' }, { ...question('n', 'Is there a report button?'), status: 'added' }],
      removed: [question('b', 'Is data minimised?', 'Data')],
      changes: { added: 1, edited: 1, removed: 1 }, hasChanges: true,
    }))
    api.bringBackDraftItem.mockResolvedValue(draft())
    const user = open()
    expect(within(await screen.findByRole('listitem', { name: 'Is age verified?' })).getByText('Edited')).toBeInTheDocument()
    expect(within(screen.getByRole('listitem', { name: 'Is there a report button?' })).getByText('New')).toBeInTheDocument()
    const removed = screen.getByRole('listitem', { name: 'Is data minimised?' })
    expect(within(removed).getByText('Removed')).toBeInTheDocument()
    expect(within(removed).getByText('Is data minimised?').closest('s')).not.toBeNull()
    await user.click(within(removed).getByRole('button', { name: 'Bring back' }))
    expect(api.bringBackDraftItem).toHaveBeenCalledWith('G1', 'b')
    await waitFor(() => expect(screen.queryByText('Removed')).not.toBeInTheDocument())
  })

  it('removes a question from the draft', async () => {
    api.removeDraftItem.mockResolvedValue(draft({ items: [draft().items[0]], removed: [question('b', 'Is data minimised?', 'Data')], changes: { added: 0, edited: 0, removed: 1 }, hasChanges: true }))
    const user = open()
    await user.click(within(await screen.findByRole('listitem', { name: 'Is data minimised?' })).getByRole('button', { name: 'Remove' }))
    expect(api.removeDraftItem).toHaveBeenCalledWith('G1', 'b')
    expect(await screen.findByText('Removed')).toBeInTheDocument()
  })

  it('edits a question in a dialog filled in with its fields', async () => {
    api.editDraftItem.mockResolvedValue(draft({ items: [{ ...question('a', 'Is age verified?'), status: 'edited' }, draft().items[1]], changes: { added: 0, edited: 1, removed: 0 }, hasChanges: true }))
    const user = open()
    await user.click(within(await screen.findByRole('listitem', { name: 'Is age checked?' })).getByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit question' })
    const text = within(dialog).getByLabelText('Question')
    expect(text).toHaveValue('Is age checked?')
    expect(within(dialog).getByLabelText('Category')).toHaveValue('Age')
    await user.clear(text)
    await user.type(text, 'Is age verified?')
    await user.click(within(dialog).getByRole('button', { name: 'Save to draft' }))
    expect(api.editDraftItem).toHaveBeenCalledWith('G1', 'a', { itemDescription: 'Is age verified?', category: 'Age', severity: 'major', reference: null })
    expect(await screen.findByText('Edited')).toBeInTheDocument()
  })

  it('adds a question, refusing an empty one with a message first', async () => {
    api.addDraftItem.mockResolvedValue(draft({ items: [...draft().items, { ...question('n', 'Is there a report button?', 'Safety'), status: 'added' }], categories: ['Age', 'Data', 'Safety'], changes: { added: 1, edited: 0, removed: 0 }, hasChanges: true }))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Add question' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add question' })
    await user.click(within(dialog).getByRole('button', { name: 'Save to draft' }))
    expect(within(dialog).getByText('Write the question.')).toBeInTheDocument()
    expect(api.addDraftItem).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText('Question'), 'Is there a report button?')
    await user.type(within(dialog).getByLabelText('Category'), 'Safety')
    await user.selectOptions(within(dialog).getByLabelText('Severity'), 'critical')
    await user.type(within(dialog).getByLabelText('Reference (optional)'), '4.2')
    await user.click(within(dialog).getByRole('button', { name: 'Save to draft' }))
    expect(api.addDraftItem).toHaveBeenCalledWith('G1', { itemDescription: 'Is there a report button?', category: 'Safety', severity: 'critical', reference: '4.2' })
    expect(await screen.findByRole('region', { name: 'Safety' })).toBeInTheDocument()
  })

  it('saves the changes as the next version after confirming, then reloads the list and the library', async () => {
    api.fetchChecklistDraft.mockResolvedValueOnce(draft({ changes: { added: 1, edited: 2, removed: 0 }, hasChanges: true })).mockResolvedValue(draft())
    api.saveDraft.mockResolvedValue({ saved: { id: 'v13', number: '1.3' }, list: list() })
    const user = open()
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' })
    expect(within(bar).getByText(/1 added, 2 edited/)).toBeInTheDocument()
    await user.click(within(bar).getByRole('button', { name: 'Save as v1.3' }))
    const dialog = await screen.findByRole('dialog', { name: 'Save checklist v1.3?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(api.saveDraft).not.toHaveBeenCalled()
    await user.click(within(bar).getByRole('button', { name: 'Save as v1.3' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Save checklist v1.3?' })).getByRole('button', { name: 'Save v1.3' }))
    expect(api.saveDraft).toHaveBeenCalledWith('G1')
    expect(await screen.findByText('Saved checklist v1.3.')).toBeInTheDocument()
    expect(reloadLibraryGuideline).toHaveBeenCalledWith('G1')
    expect(api.fetchChecklistVersions).toHaveBeenCalledTimes(2)
  })

  it('hides the unsaved-changes bar as soon as the save succeeds, before the page has read the draft again', async () => {
    api.fetchChecklistDraft.mockResolvedValueOnce(draft({ changes: { added: 0, edited: 1, removed: 0 }, hasChanges: true }))
      .mockReturnValue(new Promise(() => {}))
    api.saveDraft.mockResolvedValue({ saved: { id: 'v13', number: '1.3' }, list: list() })
    const user = open()
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' })
    await user.click(within(bar).getByRole('button', { name: 'Save as v1.3' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Save checklist v1.3?' })).getByRole('button', { name: 'Save v1.3' }))
    expect(await screen.findByText('Saved checklist v1.3.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).not.toBeInTheDocument()
  })

  it('keeps the draft and shows the server\'s message when the save is refused', async () => {
    api.fetchChecklistDraft.mockResolvedValue(draft({ changes: { added: 1, edited: 0, removed: 0 }, hasChanges: true }))
    api.saveDraft.mockRejectedValue(new TrackingApiError(409, 'Someone saved a new version a moment ago. Reload to see it.'))
    const user = open()
    await user.click(within(await screen.findByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: 'Save as v1.3' }))
    const dialog = await screen.findByRole('dialog', { name: 'Save checklist v1.3?' })
    await user.click(within(dialog).getByRole('button', { name: 'Save v1.3' }))
    expect(await within(dialog).findByText('Someone saved a new version a moment ago. Reload to see it.')).toBeInTheDocument()
    expect(reloadLibraryGuideline).not.toHaveBeenCalled()
  })

  it('discards the changes after confirming', async () => {
    api.fetchChecklistDraft.mockResolvedValue(draft({ changes: { added: 0, edited: 0, removed: 1 }, hasChanges: true }))
    api.discardDraft.mockResolvedValue(draft())
    const user = open()
    await user.click(within(await screen.findByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: 'Discard' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Discard your changes?' })).getByRole('button', { name: 'Discard changes' }))
    expect(api.discardDraft).toHaveBeenCalledWith('G1')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Unsaved changes' })).not.toBeInTheDocument())
  })
})

describe('ChecklistVersionsPage while an AI update waits for its review', () => {
  const now = question('a', 'Is age checked before sign-up?')
  const changed = decision('a', 'changed', { was: question('a', 'Is age checked?'), now, reason: 'Before sign-up now.', changes: [evidence(1)] })
  const gone = decision('b', 'remove', { was: question('b', 'Is data minimised?', 'Data'), now: null, reason: 'The clause is gone.', decision: 'waiting' })
  const review = (questions = [changed, gone]) => updateJob({ status: 'review', costUsd: 0.9, result: { questions, outcomes: [] }, usage: { b: { links: 0, audits: 0 } } })
  const reviewed = draft({ next: '2.0', items: [{ ...now, status: 'edited' }, { ...question('b', 'Is data minimised?', 'Data'), status: 'same' }], changes: { added: 0, edited: 1, removed: 0 }, hasChanges: true })

  beforeEach(() => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: review() })
    api.fetchChecklistDraft.mockResolvedValue(reviewed)
  })

  it('shows the review instead of the editor, and saves it as v2.0', async () => {
    api.saveDraft.mockResolvedValue({ saved: { id: 'v20', number: '2.0' }, list: list() })
    const user = open()
    expect(await screen.findByRole('group', { name: 'Which questions' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Edit the checklist' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save as v2.0' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/1 suggested removal is not decided\. That question stays\./)).toBeInTheDocument()
    api.fetchChecklistUpdate.mockResolvedValue({ update: { ...review(), status: 'saved' } })
    api.fetchChecklistDraft.mockResolvedValue(draft())
    await user.click(dialog.getByRole('button', { name: 'Save v2.0' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Saved checklist v2.0.')
    expect(await screen.findByRole('heading', { name: 'Edit the checklist' })).toBeInTheDocument()
    expect(reloadLibraryGuideline).toHaveBeenCalledWith('G1')
  })

  it('undoes one change', async () => {
    api.undoUpdateChange.mockResolvedValue({ update: review([{ ...changed, decision: 'undone' }, gone]), draft: { ...draft(), next: '2.0' } })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(api.undoUpdateChange).toHaveBeenCalledWith('G1', 'a')
    expect(await screen.findByText('Undone')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save as v2.0' })).toBeDisabled()
  })

  it('says that nothing had to change after the last one is undone', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: review([changed]) })
    api.undoUpdateChange.mockResolvedValue({ update: { ...review([{ ...changed, decision: 'undone' }]), status: 'nothing_changed' }, draft: draft() })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Undo the change' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Checked against version 2, nothing to change. The checklist stays v1.2.')
    expect(screen.getByRole('heading', { name: 'Edit the checklist' })).toBeInTheDocument()
  })

  it('uses an undone change again', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: review([{ ...changed, decision: 'undone' }, gone]) })
    api.redoUpdateChange.mockResolvedValue({ update: review(), draft: reviewed })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Use it again' }))
    expect(api.redoUpdateChange).toHaveBeenCalledWith('G1', 'a')
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('shows neither editor nor Save when it is not known whether a review waits, and tries again', async () => {
    api.fetchChecklistUpdate.mockRejectedValueOnce(new TrackingApiError(500, 'Something went wrong on the server. Try again.'))
    const user = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on the server')
    expect(screen.queryByRole('button', { name: /Save as|Discard|Add question/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('group', { name: 'Which questions' })).toBeInTheDocument()
  })

  it('ends a review that changed no question, without a warning', async () => {
    const unjudged = { change: evidence(5), outcome: 'not_judged' as const, reason: 'Claude gave no answer.', itemIds: [] }
    api.fetchChecklistUpdate.mockResolvedValue({ update: updateJob({ status: 'review', result: { questions: [], outcomes: [unjudged] } }) })
    api.fetchChecklistDraft.mockResolvedValue(draft())
    api.discardDraft.mockResolvedValue(draft())
    const user = open()
    const finish = await screen.findByRole('button', { name: 'Finish review' })
    expect(screen.queryByRole('button', { name: /Save as|Discard/ })).not.toBeInTheDocument()
    api.fetchChecklistUpdate.mockResolvedValue({ update: updateJob({ status: 'nothing_changed', result: { questions: [], outcomes: [unjudged] } }) })
    await user.click(finish)
    expect(api.discardDraft).toHaveBeenCalledWith('G1')
    expect(await screen.findByRole('heading', { name: 'Edit the checklist' })).toBeInTheDocument()
    // What was looked at stays to be read.
    expect(screen.getByRole('button', { name: '1 guideline change without a question' })).toBeInTheDocument()
  })

  it('decides on a removal, and says why when it fails', async () => {
    api.decideRemoval.mockRejectedValueOnce(new TrackingApiError(409, 'This checklist update is not open for review any more. Reload the page.'))
      .mockResolvedValueOnce({ update: review([changed, { ...gone, decision: 'removed' }]), draft: reviewed })
    const user = open()
    await user.click(await screen.findByRole('button', { name: /^Remove\?/ }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not open for review any more')
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(api.decideRemoval).toHaveBeenLastCalledWith('G1', 'b', 'remove')
    expect(await screen.findByText('Removed')).toBeInTheDocument()
  })

  it('warns that the paid result goes when it is discarded', async () => {
    api.discardDraft.mockResolvedValue(draft())
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/result of the AI update is thrown away.*\$0\.90/)).toBeInTheDocument()
    api.fetchChecklistUpdate.mockResolvedValue({ update: { ...review(), status: 'discarded' } })
    await user.click(dialog.getByRole('button', { name: 'Discard changes' }))
    expect(await screen.findByRole('heading', { name: 'Edit the checklist' })).toBeInTheDocument()
  })

  it('cannot be edited while the AI runs', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: updateJob() })
    api.fetchChecklistDraft.mockResolvedValue(draft())
    open()
    expect(await screen.findByText(/is being updated with AI/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Edit|Add question|Remove/ })).not.toBeInTheDocument()
  })

  it('shows a head auditor no draft', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: { ...review(), result: null, usage: {} } })
    open('head_auditor')
    expect(await screen.findByText(/Only admins edit the checklist/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Which questions' })).not.toBeInTheDocument()
    expect(api.fetchChecklistDraft).not.toHaveBeenCalled()
  })
})
