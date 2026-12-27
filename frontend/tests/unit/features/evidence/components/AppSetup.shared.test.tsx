import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import AppSetup from '../../../../../src/features/evidence/components/AppSetup'
import { makeAccount, makeAppSetup } from '../../../../../src/features/evidence/testFixtures'
import type { AppSetupResponse } from '../../../../../src/features/evidence/types'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/evidence/api')>()),
  addTestAccount: vi.fn(),
  saveAppSource: vi.fn(),
}))
const addTestAccount = vi.mocked(api.addTestAccount)

const NAMELESS = 'This project uses the test accounts of another project. Only someone who can open that project can connect or change them.'
const REPLACES = 'The first account you add here replaces the shared ones.'
const ownAccount = makeAccount({ id: 'own', label: 'My own', connection: 'not_connected', connectionCheckedAt: null })
const signedOut = makeAccount({ id: 'a2', label: 'Adult 30', loginName: null, connection: 'needs_reconnect', connectionNote: 'The app asks this account to log in.' })
const shared = (over: Partial<AppSetupResponse> = {}): AppSetupResponse =>
  makeAppSetup({ accounts: [makeAccount({ loginName: null }), signedOut], sharedFrom: { projectId: 'p-holder', title: 'Instagram audit' }, ...over })

type SetupProps = Parameters<typeof AppSetup>[0]
function show(setup: AppSetupResponse, over: Partial<SetupProps> = {}, after = setup) {
  const ui = (s: AppSetupResponse) => <MemoryRouter><AppSetup projectId="p1" onSaved={onSaved} {...over} setup={s} /></MemoryRouter>
  const onSaved = vi.fn(async () => view.rerender(ui(after)))
  const view = render(ui(setup))
  return onSaved
}
const useOthers = () => userEvent.click(screen.getByRole('button', { name: 'Use other accounts for this project' }))

beforeEach(() => {
  addTestAccount.mockReset().mockResolvedValue({ account: ownAccount })
  vi.mocked(api.saveAppSource).mockReset().mockResolvedValue({ app: { appUrl: 'https://other.example', loginDomains: [], updatedAt: '' } })
})

describe("AppSetup: with another project's accounts", () => {
  it('says whose accounts they are, with a way to that project', () => {
    show(shared())
    expect(screen.getByText(/^This project uses the test accounts of/)).toHaveTextContent('This project uses the test accounts of Instagram audit. Connect or change them there.')
    expect(screen.getByRole('link', { name: 'Instagram audit' })).toHaveAttribute('href', '/projects/p-holder')
  })

  it("doesn't name a project the reader can't open", () => {
    show(shared({ sharedFrom: { projectId: null, title: null } }))
    expect(screen.getByText(NAMELESS)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows the address and the state of each account, and nothing to change them with', () => {
    show(shared())
    expect(screen.getByText('https://app.example')).toBeInTheDocument()
    expect(screen.getByText('Connected · checked 26 Dec')).toBeInTheDocument()
    expect(within(screen.getByText('Adult 30').closest('li')!).getByText('The app asks this account to log in.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Use other accounts for this project'])
    expect(document.body).not.toHaveTextContent('null')
  })

  it('opens the form for own accounts, with the address filled in and none of the shared accounts', async () => {
    show(shared())
    await useOthers()
    expect(screen.getByLabelText('App address')).toHaveValue('https://app.example')
    expect(screen.getByText(REPLACES)).toBeInTheDocument()
    expect(screen.queryByText('Teen 15')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add test account' })).toBeEnabled()
  })

  it('goes back to the shared accounts as long as none was added', async () => {
    show(shared())
    await useOthers()
    await userEvent.click(screen.getByRole('button', { name: 'Keep using the shared accounts' }))
    expect(screen.getByText('Teen 15')).toBeInTheDocument()
    expect(screen.queryByLabelText('App address')).not.toBeInTheDocument()
  })

  it('keeps the form open, with the saved address, when only the address was saved', async () => {
    show(shared())
    await useOthers()
    await userEvent.clear(screen.getByLabelText('App address'))
    await userEvent.type(screen.getByLabelText('App address'), 'https://other.example')
    await userEvent.click(screen.getByRole('button', { name: 'Save app address' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Saved: https://other.example')
    expect(screen.getByLabelText('App address')).toHaveValue('https://other.example')
  })

  it("uses the project's own accounts from the first one that is added", async () => {
    show(shared(), {}, makeAppSetup({ accounts: [ownAccount] }))
    await useOthers()
    await userEvent.click(screen.getByRole('button', { name: 'Add test account' }))
    await userEvent.type(screen.getByLabelText('Account name'), 'My own')
    await userEvent.type(screen.getByLabelText('Login name'), 'own.login')
    await userEvent.type(screen.getByLabelText('Password'), 'pw')
    await userEvent.click(screen.getByRole('button', { name: 'Save account' }))
    expect(addTestAccount).toHaveBeenCalledWith('p1', expect.objectContaining({ label: 'My own' }))
    expect(await screen.findByRole('button', { name: 'Connect My own' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(REPLACES)).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Keep using the shared accounts' })).not.toBeInTheDocument()
  })

  it('offers no own accounts without the secret key, and none on a submitted audit', () => {
    const { unmount } = render(<MemoryRouter><AppSetup projectId="p1" setup={shared()} onSaved={vi.fn()} canWriteAccounts={false} /></MemoryRouter>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    unmount()
    show(shared(), { disabled: true })
    expect(screen.getByRole('button', { name: 'Use other accounts for this project' })).toBeDisabled()
  })
})
