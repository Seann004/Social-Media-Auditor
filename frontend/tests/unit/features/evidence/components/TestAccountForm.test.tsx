import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import AccountRow from '../../../../../src/features/evidence/components/AccountRow'
import TestAccountForm from '../../../../../src/features/evidence/components/TestAccountForm'
import type { TestAccountView } from '../../../../../src/features/evidence/types'

const VIEW: TestAccountView = {
  id: 'a1', label: 'Teen 14', ageGroup: 'under_18', age: 14, loginName: 'teen14@example.test', handles: [], untouched: true, hasPassword: true, updatedAt: '',
}
const REFUSED = "SafetyAudit has changed this account's settings before (even if it put them back), so it can't be marked untouched. Add a new account instead."

async function fillNew(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText('Account name'), 'Teen 14')
  await user.type(screen.getByLabelText('Login name'), 'teen14@example.test')
  await user.type(screen.getByLabelText('Password'), 'pw-123')
}

describe('C5: the untouched checkbox', () => {
  it('starts unticked for a new account', () => {
    render(<TestAccountForm onSubmit={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('checkbox', { name: /untouched account/i })).not.toBeChecked()
  })

  it('sends untouched when ticked and saved', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(null)
    render(<TestAccountForm onSubmit={onSubmit} onCancel={vi.fn()} />)
    await fillNew(user)
    await user.click(screen.getByRole('checkbox', { name: /untouched account/i }))
    await user.click(screen.getByRole('button', { name: 'Save account' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ untouched: true }))
  })

  it('sends untouched false when left unticked', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(null)
    render(<TestAccountForm onSubmit={onSubmit} onCancel={vi.fn()} />)
    await fillNew(user)
    await user.click(screen.getByRole('button', { name: 'Save account' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ untouched: false }))
  })

  it('shows the box ticked when editing an untouched account', () => {
    render(<TestAccountForm initial={VIEW} onSubmit={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('checkbox', { name: /untouched account/i })).toBeChecked()
  })

  it('explains what untouched means', () => {
    render(<TestAccountForm onSubmit={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByText(/never changes its settings/i)).toBeInTheDocument()
  })

  it('shows the refusal in the error line', async () => {
    const user = userEvent.setup()
    render(<TestAccountForm initial={{ ...VIEW, untouched: false }} onSubmit={vi.fn().mockResolvedValue(REFUSED)} onCancel={vi.fn()} />)
    await user.click(screen.getByRole('checkbox', { name: /untouched account/i }))
    await user.click(screen.getByRole('button', { name: 'Save account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("can't be marked untouched")
  })
})

describe('C5: the Untouched tag on the account row', () => {
  const row = (account: TestAccountView) =>
    render(<ul><AccountRow account={account} disabled={false} canEdit onEdit={vi.fn()} onRemove={vi.fn()} /></ul>)

  it('shows the tag on an untouched account', () => {
    row(VIEW)
    const li = screen.getByText('Teen 14').closest('li')!
    expect(within(li).getByText('Untouched').className).toMatch(/\brounded-full\b/)
  })

  it('shows no tag on a normal account', () => {
    row({ ...VIEW, untouched: false })
    expect(screen.queryByText('Untouched')).toBeNull()
  })
})
