import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from '../../../../../src/lib/db'
import AddLinkPanel from '../../../../../src/features/guidelines/components/AddLinkPanel'

vi.mock('../../../../../src/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../src/lib/db')>()
  return { ...actual, fetchGuidelineItems: vi.fn(), addManualLink: vi.fn() }
})

const fetchItems = vi.mocked(db.fetchGuidelineItems)
const addLink = vi.mocked(db.addManualLink)

const GUIDELINES = [
  { id: 'ONSA', name: 'ONSA Code', shortName: 'ONSA' },
  { id: 'RMC', name: 'Risk Mitigation Code', shortName: 'RMC' },
]

const item = (itemId: string, guidelineId: string, itemCode: string, itemDescription: string) =>
  ({ itemId, guidelineId, itemCode, itemDescription, category: 'Safety', severity: 'major', reference: null, itemName: null, rowType: null, helpText: null, verbatimClauseText: null, answerOptions: null }) as db.DbChecklistItem

beforeEach(() => {
  vi.clearAllMocks()
  fetchItems.mockImplementation(async (id) => id === 'ONSA'
    ? [item('a1', 'ONSA', 'A1', 'Parents can monitor activity'), item('a2', 'ONSA', 'A2', 'Age is verified at sign-up')]
    : [item('b19', 'RMC', 'B19', 'Users can manage their safety settings')])
  addLink.mockResolvedValue({ created: true })
})

async function pick(user: ReturnType<typeof userEvent.setup>, side: 'First' | 'Second', framework: string, itemId: string) {
  await user.selectOptions(screen.getByLabelText(`${side} framework`), framework)
  await waitFor(() => expect(screen.getByLabelText(`${side} item`)).not.toBeDisabled())
  await user.selectOptions(screen.getByLabelText(`${side} item`), itemId)
}

describe('AddLinkPanel', () => {
  it('adds a link between two items of different frameworks', async () => {
    const user = userEvent.setup()
    const onAdded = vi.fn()
    render(<AddLinkPanel guidelines={GUIDELINES} onAdded={onAdded} />)
    await user.click(screen.getByRole('button', { name: 'Add link' }))
    await pick(user, 'First', 'ONSA', 'a1')
    await pick(user, 'Second', 'RMC', 'b19')
    await user.click(screen.getByLabelText('Same requirement'))
    await user.type(screen.getByLabelText('Why they match (optional)'), 'Both are safety tools')
    await user.click(screen.getAllByRole('button', { name: 'Add link' }).at(-1)!)
    expect(addLink).toHaveBeenCalledWith('a1', 'b19', 'equivalent', 'Both are safety tools')
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(true))
  })

  it('narrows the items by search', async () => {
    const user = userEvent.setup()
    render(<AddLinkPanel guidelines={GUIDELINES} onAdded={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Add link' }))
    await user.selectOptions(screen.getByLabelText('First framework'), 'ONSA')
    await waitFor(() => expect(screen.getByRole('option', { name: /A2 · Age/ })).toBeInTheDocument())
    await user.type(screen.getByLabelText('Search first items'), 'parents')
    expect(screen.queryByRole('option', { name: /A2 · Age/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /A1 · Parents/ })).toBeInTheDocument()
  })

  it('will not link two items of one framework', async () => {
    const user = userEvent.setup()
    render(<AddLinkPanel guidelines={GUIDELINES} onAdded={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Add link' }))
    await pick(user, 'First', 'ONSA', 'a1')
    await pick(user, 'Second', 'ONSA', 'a2')
    expect(screen.getByRole('alert')).toHaveTextContent('two different frameworks')
    expect(screen.getAllByRole('button', { name: 'Add link' }).at(-1)).toBeDisabled()
  })

  it('shows the error when saving fails', async () => {
    addLink.mockRejectedValue(new Error('Both items must be checklist items of a framework.'))
    const user = userEvent.setup()
    render(<AddLinkPanel guidelines={GUIDELINES} onAdded={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Add link' }))
    await pick(user, 'First', 'ONSA', 'a1')
    await pick(user, 'Second', 'RMC', 'b19')
    await user.click(screen.getAllByRole('button', { name: 'Add link' }).at(-1)!)
    expect(await screen.findByRole('alert')).toHaveTextContent('Both items must be checklist items')
  })
})
