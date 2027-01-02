import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/assignments/api', () => ({ fetchWork: vi.fn(), previewWork: vi.fn(), saveWork: vi.fn() }))
import * as api from '../../../../../src/features/assignments/api'
import AssignWorkTab from '../../../../../src/features/assignments/components/AssignWorkTab'
import { useAssignments } from '../../../../../src/features/assignments/useAssignments'
import type { Guideline, User } from '../../../../../src/types'
import { ALI, MEI, NO_EFFECTS, headWork } from '../sample'

const fetchWork = vi.mocked(api.fetchWork)
const previewWork = vi.mocked(api.previewWork)
const saveWork = vi.mocked(api.saveWork)

const person = (id: string, name: string): User => ({ id, name, role: 'auditor', initials: name[0], color: 'bg-emerald-500' })
const PEOPLE = [person(ALI, 'Ali'), person(MEI, 'Mei')]
const IDS = PEOPLE.map((p) => p.id)
const GUIDELINES = [{ id: 'g1', name: 'Children Code' }, { id: 'g2', name: 'Age Act' }] as Guideline[]
const actions = { onAddAuditor: vi.fn(), onOpenGuidelines: vi.fn(), onSaved: vi.fn() }

function Tab({ auditors }: { auditors: User[] }) {
  const assignments = useAssignments('p1', auditors.length === 0 ? [] : IDS)
  return <AssignWorkTab assignments={assignments} auditors={auditors} guidelines={GUIDELINES} {...actions} />
}
const open = async (auditors = PEOPLE) => {
  render(<Tab auditors={auditors} />)
  await waitFor(() => expect(screen.queryByText('Loading the work…')).toBeNull())
}
const box = (name: string) => screen.getByRole('checkbox', { name })
const saveButton = () => screen.getByRole('button', { name: 'Save' })

beforeEach(() => {
  vi.resetAllMocks()
  fetchWork.mockResolvedValue(headWork())
  previewWork.mockResolvedValue(NO_EFFECTS)
  saveWork.mockResolvedValue(headWork({ revision: 5 }))
})

describe('the Assign work tab', () => {
  it('groups the items by guideline and section, with the right ticks', async () => {
    await open()
    const code = screen.getByRole('region', { name: 'Children Code' })
    expect(within(code).getByText('Privacy')).toBeInTheDocument()
    expect(within(code).queryByText('Age')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Age Act' })).getByText('Age')).toBeInTheDocument()
    expect(box('Ali does Privacy')).toBeChecked()
    expect(box('Mei does Privacy')).not.toBeChecked()
    expect(box('Mei does Safety > Reporting')).toBePartiallyChecked()
  })

  it('ticks the items of a section, and lets one item differ', async () => {
    await open()
    await userEvent.click(box('Mei does Privacy'))
    await userEvent.click(screen.getByRole('button', { name: /Show the items of Privacy/ }))
    expect(box('Mei does A1')).toBeChecked()
    await userEvent.click(box('Mei does A1'))
    expect(box('Mei does Privacy')).toBePartiallyChecked()
    expect(box('Ali does A1')).toBeChecked()
  })

  it('only says who does what: items that are off are not listed, and nothing is switched on or off here', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: /Show the items of Privacy/ }))
    expect(screen.queryByText('Text of a3')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /^Audit / })).toBeNull()
    expect(screen.getByText('2 items', { selector: 'button[aria-expanded="true"] span' })).toBeInTheDocument()
  })

  it('points to the Checklist tab when every item is off', async () => {
    fetchWork.mockResolvedValue(headWork({ items: headWork().items.map((i) => ({ ...i, on: false })) }))
    await open()
    expect(screen.getByText('Every item is turned off. Turn items on in the Checklist tab.')).toBeInTheDocument()
  })

  it('says when nobody is assigned, until someone is', async () => {
    await open()
    const act = within(screen.getByRole('region', { name: 'Age Act' }))
    expect(act.getByText('Nobody assigned')).toBeInTheDocument()
    await userEvent.click(box('Mei does Age'))
    expect(act.queryByText('Nobody assigned')).toBeNull()
  })

  it('shows the save bar only while something has changed', async () => {
    const bar = () => screen.queryByRole('button', { name: 'Save' })
    await open()
    expect(bar()).toBeNull()
    expect(screen.queryByText(/nobody assigned$/)).toBeNull()
    await userEvent.click(box('Mei does Privacy'))
    expect(bar()).toBeEnabled()
    expect(screen.getByText('1 item has nobody assigned')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo changes' }))
    expect(bar()).toBeNull()
    await userEvent.click(box('Mei does Age'))
    await userEvent.click(saveButton())
    await waitFor(() => expect(bar()).toBeNull())
  })

  it('saves straight away when nothing is lost', async () => {
    await open()
    await userEvent.click(box('Mei does Age'))
    await userEvent.click(saveButton())
    await waitFor(() => expect(actions.onSaved).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveWork).toHaveBeenCalledTimes(1)
  })

  it('lists the effects first, and saves only when they are confirmed', async () => {
    previewWork.mockResolvedValue({ ...NO_EFFECTS, stopCounting: [{ itemId: 'a1', userId: ALI }, { itemId: 'a2', userId: ALI }], reopen: [MEI], lookAgain: ['b1'] })
    await open()
    await userEvent.click(box('Ali does Privacy'))
    await userEvent.click(saveButton())
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('2 answers by Ali will stop counting')
    expect(dialog).toHaveTextContent("Mei's submitted part will open again")
    expect(dialog).toHaveTextContent('1 final answer will need another look')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(saveWork).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(saveButton())
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(saveWork).toHaveBeenCalledTimes(1))
  })

  it('keeps the ticks after a refused save, and offers to reload', async () => {
    saveWork.mockRejectedValue(Object.assign(new Error('Someone changed the work meanwhile. Reload to see it.'), { status: 409 }))
    await open()
    await userEvent.click(box('Mei does Age'))
    await userEvent.click(saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed the work meanwhile. Reload to see it.')
    expect(box('Mei does Age')).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(box('Mei does Age')).not.toBeChecked())
  })

  it('explains the first save in a project that was never divided, and lets it be saved as it is', async () => {
    fetchWork.mockResolvedValue(headWork({ divided: false, assignments: [] }))
    await open()
    expect(screen.getByText(/everyone does everything/i)).toBeInTheDocument()
    expect(box('Mei does Age')).toBeChecked()
    expect(saveButton()).toBeEnabled()
  })

  it('asks for an auditor when there is none', async () => {
    await open([])
    expect(screen.getByText('No auditors on this project yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add an auditor' }))
    expect(actions.onAddAuditor).toHaveBeenCalled()
  })

  it('can be read but not changed while the project is waiting for review', async () => {
    fetchWork.mockResolvedValue(headWork({ submissionStatus: 'pending_review' }))
    await open()
    expect(screen.getByText(/waiting for your review/i)).toBeInTheDocument()
    expect(box('Ali does Privacy')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('offers to try again when the work could not be read', async () => {
    fetchWork.mockRejectedValueOnce(Object.assign(new Error('The server broke.'), { status: 500 }))
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent('The server broke.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Children Code' })).toBeInTheDocument()
  })

  it('leads to the Guidelines tab', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Add or remove guidelines' }))
    expect(actions.onOpenGuidelines).toHaveBeenCalled()
  })
})
