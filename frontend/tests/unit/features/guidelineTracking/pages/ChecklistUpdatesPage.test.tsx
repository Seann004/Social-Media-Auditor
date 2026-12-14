import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchUpdates: vi.fn(),
  acceptUpdate: vi.fn(),
  rejectUpdate: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import ChecklistUpdatesPage from '../../../../../src/features/guidelineTracking/pages/ChecklistUpdatesPage'
import { useStore } from '../../../../../src/store/useStore'
import { update } from '../sample'

const api = vi.mocked(trackingApi)
const reload = vi.fn()

const edit = update()
const added = update({
  id: 's2', kind: 'add', itemId: null, reference: '2.4', category: 'Reports', oldQuestion: null, question: 'Is a yearly report published?', oldClauseText: null, clauseText: 'Publish a yearly report.',
  changes: [{ clause: '2.4', before: null, after: 'Publish a yearly report.', parts: [{ op: 'added', text: 'Publish a yearly report.' }], direction: 'stricter', reason: 'It adds a duty.' }],
})
const removed = update({
  id: 's3', kind: 'remove', itemId: 'i3', reference: '3.1', oldQuestion: 'Are records kept?', question: null, oldClauseText: 'Keep records.', clauseText: null,
  changes: [{ clause: '3.1', before: 'Keep records.', after: null, parts: [{ op: 'removed', text: 'Keep records.' }], direction: 'looser', reason: 'A duty was removed.' }],
})
const decided = (status: 'accepted' | 'rejected', of = edit) => ({ ...of, status, decidedAt: '2026-02-03T09:00:00Z' })

function open(role: 'admin' | 'head_auditor' = 'admin', state?: unknown) {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }], reloadLibraryGuideline: reload,
    guidelines: [{ id: 'G1', name: 'Children Code', categories: ['Accounts', 'Reports'] }],
  } as never)
  render(
    <MemoryRouter initialEntries={[{ pathname: '/guidelines/G1/updates', state }]}>
      <Routes><Route path="/guidelines/:id/updates" element={<ChecklistUpdatesPage />} /></Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const card = (name: RegExp) => screen.findByRole('article', { name })

beforeEach(() => {
  vi.resetAllMocks()
  reload.mockResolvedValue(undefined)
  api.fetchUpdates.mockResolvedValue({ suggestions: [edit, added, removed] })
})

describe('ChecklistUpdatesPage', () => {
  it('shows what changed, what it means, and the old and new checklist text', async () => {
    open()
    const shown = await card(/Change item 2\.1/)
    expect(shown).toHaveTextContent('Stricter')
    expect(shown).toHaveTextContent('"should" became "must".')
    expect(shown.querySelector('del')).toHaveTextContent('should')
    expect(shown.querySelector('ins')).toHaveTextContent('must')
    expect(shown).toHaveTextContent('Should accounts be private?')
    expect(within(shown).getByLabelText('New question')).toHaveValue('Are accounts private?')
    expect(within(shown).getByLabelText('New clause text')).toHaveValue('Accounts must be private.')
    expect(within(shown).getByLabelText('Severity')).toHaveValue('major')
    expect(screen.getByText(/running audits keep the checklist they started with/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /3 updates wait/i })).toBeInTheDocument()
  })

  it('lists them in the order of the guideline, whatever order they come in', async () => {
    const at = (reference: string | null, i: number) => update({ id: `o${i}`, reference })
    api.fetchUpdates.mockResolvedValue({ suggestions: ['10.1', null, '2.4', '3.1', '2.10'].map(at) })
    open()
    await card(/Change item 10\.1/)
    expect(screen.getAllByRole('article').map((a) => /item\s*(\d+\.\d+)/.exec(a.textContent ?? '')?.[1] ?? null)).toEqual(['2.4', '2.10', '3.1', '10.1', null])
  })

  it('saves only what the admin changed in it, then reads the checklist again', async () => {
    api.acceptUpdate.mockResolvedValue({ suggestions: [decided('accepted'), added, removed] })
    const user = open()
    const shown = await card(/Change item 2\.1/)
    const question = within(shown).getByLabelText('New question')
    await user.clear(question)
    await user.type(question, 'Is every account private?')
    await user.selectOptions(within(shown).getByLabelText('Severity'), 'critical')
    await user.click(within(shown).getByRole('button', { name: 'Update the checklist' }))
    expect(api.acceptUpdate).toHaveBeenCalledWith('G1', 's1', { question: 'Is every account private?', severity: 'critical' })
    expect(reload).toHaveBeenCalledWith('G1')
    await waitFor(() => expect(screen.queryByRole('article', { name: /Change item 2\.1/ })).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent(/updated/i)
    expect(screen.getByRole('heading', { name: /2 updates wait/i })).toBeInTheDocument()
  })

  it('adds a new item in the category the admin chooses', async () => {
    api.acceptUpdate.mockResolvedValue({ suggestions: [edit, decided('accepted', added), removed] })
    const user = open()
    const shown = await card(/New item 2\.4/)
    const category = within(shown).getByLabelText('Category')
    expect(category).toHaveValue('Reports')
    await user.clear(category)
    await user.type(category, 'Transparency')
    await user.click(within(shown).getByRole('button', { name: 'Add to the checklist' }))
    expect(api.acceptUpdate).toHaveBeenCalledWith('G1', 's2', { category: 'Transparency' })
  })

  it('removes an item only after a confirmation', async () => {
    api.acceptUpdate.mockResolvedValue({ suggestions: [edit, added, decided('accepted', removed)] })
    const user = open()
    const shown = await card(/Remove item 3\.1/)
    expect(within(shown).queryByRole('textbox')).not.toBeInTheDocument()
    await user.click(within(shown).getByRole('button', { name: 'Remove from the checklist' }))
    expect(api.acceptUpdate).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove item' }))
    expect(api.acceptUpdate).toHaveBeenCalledWith('G1', 's3', {})
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('never brings back a decided update, whichever answer comes last', async () => {
    let answerFirst: (value: { suggestions: typeof edit[] }) => void = () => {}
    api.acceptUpdate.mockReturnValue(new Promise((resolve) => { answerFirst = resolve }))
    api.rejectUpdate.mockResolvedValue({ suggestions: [edit, decided('rejected', added), removed] })
    const user = open()
    await user.click(within(await card(/Change item 2\.1/)).getByRole('button', { name: 'Update the checklist' }))
    await user.click(within(await card(/New item 2\.4/)).getByRole('button', { name: 'Leave as it is' }))
    await waitFor(() => expect(screen.queryByRole('article', { name: /New item 2\.4/ })).not.toBeInTheDocument())
    // The server wrote this answer before it heard of the second decision.
    answerFirst({ suggestions: [decided('accepted'), added, removed] })
    await waitFor(() => expect(screen.queryByRole('article', { name: /Change item 2\.1/ })).not.toBeInTheDocument())
    expect(screen.queryByRole('article', { name: /New item 2\.4/ })).not.toBeInTheDocument()
  })

  it('leaves the checklist as it is', async () => {
    api.rejectUpdate.mockResolvedValue({ suggestions: [decided('rejected'), added, removed] })
    const user = open()
    await user.click(within(await card(/Change item 2\.1/)).getByRole('button', { name: 'Leave as it is' }))
    expect(api.rejectUpdate).toHaveBeenCalledWith('G1', 's1')
    expect(reload).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('article', { name: /Change item 2\.1/ })).not.toBeInTheDocument())
  })

  it('keeps what was typed and says why when it cannot be saved', async () => {
    api.acceptUpdate.mockRejectedValue(new trackingApi.TrackingApiError(409, 'Someone already decided on this suggestion. Reload the page.'))
    const user = open()
    const shown = await card(/Change item 2\.1/)
    await user.type(within(shown).getByLabelText('New question'), ' Always?')
    await user.click(within(shown).getByRole('button', { name: 'Update the checklist' }))
    expect(await within(shown).findByRole('alert')).toHaveTextContent('Someone already decided')
    expect(within(shown).getByLabelText('New question')).toHaveValue('Are accounts private? Always?')
    expect(within(shown).getByRole('button', { name: 'Update the checklist' })).toBeEnabled()
  })

  it('does not save an empty question', async () => {
    const user = open()
    const shown = await card(/Change item 2\.1/)
    await user.clear(within(shown).getByLabelText('New question'))
    expect(within(shown).getByRole('button', { name: 'Update the checklist' })).toBeDisabled()
  })

  it('says so when the saved change only shows after a reload', async () => {
    api.acceptUpdate.mockResolvedValue({ suggestions: [decided('accepted'), added, removed] })
    reload.mockRejectedValue(new Error('down'))
    const user = open()
    await user.click(within(await card(/Change item 2\.1/)).getByRole('button', { name: 'Update the checklist' }))
    expect(await screen.findByRole('status')).toHaveTextContent(/reload/i)
  })

  it('keeps the decided ones as history, the latest first', async () => {
    api.fetchUpdates.mockResolvedValue({ suggestions: [decided('rejected', added), { ...decided('accepted', removed), decidedAt: '2026-02-05T09:00:00Z' }, { ...decided('accepted'), decidedAt: '2026-02-04T09:00:00Z' }] })
    const user = open()
    expect(await screen.findByText(/nothing waits for a decision/i)).toBeInTheDocument()
    await user.click(screen.getByText('Decided earlier (3)'))
    const rows = within(screen.getByRole('list', { name: 'Decided earlier' })).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/Item removed.*5 Feb 2026.*Are records kept\?/)
    expect(rows[1]).toHaveTextContent(/Item changed.*4 Feb 2026.*Are accounts private\?/)
    expect(rows[2]).toHaveTextContent(/Left as it was.*3 Feb 2026.*Is a yearly report published\?/)
  })

  it('lets a head auditor read, not decide', async () => {
    open('head_auditor')
    const shown = await card(/Change item 2\.1/)
    expect(shown).toHaveTextContent('Are accounts private?')
    expect(within(shown).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(shown).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText(/an admin decides/i)).toBeInTheDocument()
  })

  it('passes on what the search could not do, and offers to try again when the list does not load', async () => {
    api.fetchUpdates.mockRejectedValueOnce(new trackingApi.TrackingApiError(0, 'Could not reach the server.'))
    const user = open('admin', { notice: 'AI was busy, so fixed rules wrote the questions.' })
    expect(screen.getByText('AI was busy, so fixed rules wrote the questions.')).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await card(/Change item 2\.1/)).toBeInTheDocument()
  })
})
