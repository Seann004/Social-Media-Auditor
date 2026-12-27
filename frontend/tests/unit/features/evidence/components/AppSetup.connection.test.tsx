import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../../src/features/evidence/api'
import AppSetup from '../../../../../src/features/evidence/components/AppSetup'
import { makeAccount, makeAppSetup } from '../../../../../src/features/evidence/testFixtures'
import type { AppSetupResponse, ConnectionCheckResponse, TestAccountView } from '../../../../../src/features/evidence/types'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/evidence/api')>()),
  checkConnection: vi.fn(),
  openSignInWindow: vi.fn(),
  getSignInPicture: vi.fn(),
  signInCancel: vi.fn(),
  updateTestAccount: vi.fn(),
  deleteTestAccount: vi.fn(),
}))
const checkConnection = vi.mocked(api.checkConnection)
const openSignInWindow = vi.mocked(api.openSignInWindow)

const REASON = 'The app asks this account to log in.'
const IN_USE = "A check is using the test accounts. You can connect or check them once it's finished."
const connected = makeAccount()
const signedOut = makeAccount({ id: 'a2', label: 'Adult 30', ageGroup: 'adult', age: 30, connection: 'needs_reconnect', connectionNote: REASON })
const notConnected = makeAccount({ id: 'a3', label: 'New one', connection: 'not_connected', connectionCheckedAt: null })
const all = makeAppSetup({ accounts: [connected, signedOut, notConnected] })

type SetupProps = Parameters<typeof AppSetup>[0]
/** Shows the set-up as the drawer does: reloading it shows `after`. */
function show(setup: AppSetupResponse, over: Partial<SetupProps> = {}, after = setup) {
  const onSaved = vi.fn(async () => view.rerender(<AppSetup projectId="p1" onSaved={onSaved} {...over} setup={after} />))
  const view = render(<AppSetup projectId="p1" onSaved={onSaved} {...over} setup={setup} />)
  return onSaved
}
const row = (label: string): HTMLElement => screen.getByText(label).closest('li')!
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const connectionButtons = (label: string): (string | null)[] =>
  within(row(label)).getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((name) => !/^(Edit|Remove) /.test(name ?? ''))
const found = (account: TestAccountView, note: string | null = null): ConnectionCheckResponse => ({ account, note })

beforeEach(() => {
  checkConnection.mockReset().mockResolvedValue(found(connected))
  openSignInWindow.mockReset().mockResolvedValue({ windowId: 'w1' })
  vi.mocked(api.getSignInPicture).mockReset().mockResolvedValue(null)
  vi.mocked(api.signInCancel).mockReset().mockResolvedValue(undefined)
  vi.mocked(api.updateTestAccount).mockReset().mockResolvedValue({ account: connected })
  vi.mocked(api.deleteTestAccount).mockReset().mockResolvedValue(undefined)
})

describe('AppSetup: whether each account is connected', () => {
  it('shows the state and the one button that fits it', () => {
    show(all)
    expect(within(row('Teen 15')).getByText('Connected · checked 26 Dec')).toBeInTheDocument()
    expect(connectionButtons('Teen 15')).toEqual(['Check again Teen 15'])
    expect(within(row('Adult 30')).getByText('Needs reconnect')).toBeInTheDocument()
    expect(connectionButtons('Adult 30')).toEqual(['Reconnect Adult 30'])
    expect(within(row('New one')).getByText('Not connected')).toBeInTheDocument()
    expect(connectionButtons('New one')).toEqual(['Connect New one'])
  })

  it('says why an account needs reconnecting, and that a person confirmed another', () => {
    const note = "Confirmed by a person. SafetyAudit couldn't check it itself."
    show(makeAppSetup({ accounts: [{ ...connected, connectionNote: note }, signedOut] }))
    expect(within(row('Adult 30')).getByText(REASON).className).toMatch(/amber-/)
    expect(within(row('Teen 15')).getByText(note).className).toMatch(/slate-/)
  })

  it.each([['Connect New one', 'a3'], ['Reconnect Adult 30', 'a2']])('%s opens the sign-in window of that account', async (name, id) => {
    show(all)
    await userEvent.click(button(name))
    expect(openSignInWindow).toHaveBeenCalledWith('p1', id)
    expect(await screen.findByRole('region', { name: /^Sign in to the app as/ })).toBeInTheDocument()
  })

  it('opens one window at a time: the other accounts wait until it is closed', async () => {
    show(all)
    await userEvent.click(button('Connect New one'))
    for (const name of ['Connect New one', 'Reconnect Adult 30', 'Check again Teen 15']) expect(button(name)).toBeDisabled()
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    for (const name of ['Connect New one', 'Reconnect Adult 30', 'Check again Teen 15']) expect(button(name)).toBeEnabled()
  })

  it('offers no connecting on a server without its secret key, but still shows the states', () => {
    show(all, { canWriteAccounts: false })
    expect(screen.queryByRole('button', { name: /^(Connect|Reconnect|Check again)/ })).not.toBeInTheDocument()
    expect(screen.getByText('Needs reconnect')).toBeInTheDocument()
  })
})

describe('AppSetup: Check again', () => {
  it('says that it is checking, then that the account is still signed in, on its row', async () => {
    let answer: (value: ConnectionCheckResponse) => void = () => undefined
    checkConnection.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const later = makeAppSetup({ accounts: [{ ...connected, connectionCheckedAt: '2026-12-27T09:00:00.000Z' }] })
    const onSaved = show(makeAppSetup(), {}, later)
    await userEvent.click(button('Check again Teen 15'))
    expect(checkConnection).toHaveBeenCalledWith('p1', 'a1')
    expect(within(row('Teen 15')).getByRole('status')).toHaveTextContent('Checking the sign-in…')
    await act(async () => answer(found(later.accounts[0])))
    expect(within(row('Teen 15')).getByRole('status')).toHaveTextContent('Still signed in.')
    expect(within(row('Teen 15')).getByText('Connected · checked 27 Dec')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('leaves no other account to be connected or checked while it checks one', async () => {
    checkConnection.mockReturnValue(new Promise(() => undefined))
    show(all)
    await userEvent.click(button('Check again Teen 15'))
    expect(button('Check again Teen 15')).toBeDisabled()
    expect(button('Reconnect Adult 30')).toBeDisabled()
    expect(button('Connect New one')).toBeDisabled()
  })

  it('says only once why the account needs reconnecting', async () => {
    const now = makeAccount({ connection: 'needs_reconnect', connectionNote: REASON })
    checkConnection.mockResolvedValue(found(now, REASON))
    show(makeAppSetup(), {}, makeAppSetup({ accounts: [now] }))
    await userEvent.click(button('Check again Teen 15'))
    expect(await screen.findByRole('button', { name: 'Reconnect Teen 15' })).toBeInTheDocument()
    expect(within(row('Teen 15')).getAllByText(REASON)).toHaveLength(1)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it("says why when it can't tell", async () => {
    const note = "The app's page didn't load on this server."
    checkConnection.mockResolvedValue(found(connected, note))
    show(makeAppSetup())
    await userEvent.click(button('Check again Teen 15'))
    await waitFor(() => expect(within(row('Teen 15')).getByRole('status')).toHaveTextContent(note))
    expect(screen.queryByText('Still signed in.')).not.toBeInTheDocument()
  })

  it('shows a refusal on the row, and looks again at what the server has', async () => {
    checkConnection.mockRejectedValue(new EvidenceApiError(409, 'Connect this account first.'))
    const onSaved = show(makeAppSetup(), {}, makeAppSetup({ accounts: [{ ...connected, connection: 'not_connected' }] }))
    await userEvent.click(button('Check again Teen 15'))
    expect(await within(row('Teen 15')).findByRole('alert')).toHaveTextContent('Connect this account first.')
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(button('Connect Teen 15')).toBeEnabled()
  })

  it.each([
    ['the account is changed', async () => {
      await userEvent.click(button('Edit Teen 15'))
      await userEvent.click(button('Save account'))
    }],
    ['another one is connected', async () => userEvent.click(button('Connect New one'))],
    ['another one is removed', async () => userEvent.click(button('Remove Adult 30'))],
  ])('forgets what it said once %s', async (_when, act_) => {
    show(all)
    await userEvent.click(button('Check again Teen 15'))
    expect(await screen.findByText('Still signed in.')).toBeInTheDocument()
    await act_()
    await waitFor(() => expect(screen.queryByText('Still signed in.')).not.toBeInTheDocument())
  })
})

describe('AppSetup: while a run uses the accounts', () => {
  it('leaves Connect and Check again off, and says why', () => {
    show(all, { accountsInUse: true })
    expect(screen.getByText(IN_USE)).toBeInTheDocument()
    for (const name of ['Check again Teen 15', 'Connect New one']) {
      expect(button(name)).toBeDisabled()
      expect(button(name)).toHaveAccessibleDescription(IN_USE)
    }
  })

  it('still lets an account that needs reconnecting be reconnected: the run has stopped using it', () => {
    show(all, { accountsInUse: true })
    expect(button('Reconnect Adult 30')).toBeEnabled()
    expect(button('Reconnect Adult 30')).not.toHaveAccessibleDescription()
  })

  it.each<[string, AppSetupResponse, Partial<SetupProps>]>([
    ['the only account can be reconnected', makeAppSetup({ accounts: [signedOut] }), {}],
    ['a server without its secret key has no such buttons', all, { canWriteAccounts: false }],
  ])('gives no reason when nothing is held back: %s', (_, setup, over) => {
    show(setup, { accountsInUse: true, ...over })
    expect(screen.queryByText(IN_USE)).not.toBeInTheDocument()
  })
})

describe('AppSetup: on a submitted audit', () => {
  it('changes nothing of this project, but its accounts can be connected and checked: other projects may use them', async () => {
    show(all, { disabled: true })
    for (const name of ['Edit Teen 15', 'Remove Teen 15', 'Add test account', 'Save app address']) expect(button(name)).toBeDisabled()
    expect(button('Check again Teen 15')).toBeEnabled()
    await userEvent.click(button('Reconnect Adult 30'))
    expect(openSignInWindow).toHaveBeenCalledWith('p1', 'a2')
  })
})
