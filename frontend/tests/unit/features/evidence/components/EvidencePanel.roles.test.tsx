import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../../src/features/evidence/api'
import EvidencePanel from '../../../../../src/features/evidence/components/EvidencePanel'
import { makeAccount, makeAppSetup, makeAudit, makeAuditOffer, makeRun, makeSuggestion } from '../../../../../src/features/evidence/testFixtures'
import type { RunView } from '../../../../../src/features/evidence/types'
import { useEvidence } from '../../../../../src/features/evidence/useEvidence'
import { forgetItemKinds } from '../../../../../src/features/evidence/useItemKinds'
import { useStore } from '../../../../../src/store/useStore'
import type { ChecklistItem, UserRole } from '../../../../../src/types'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/evidence/api')>()),
  getSources: vi.fn(),
  getLatestRun: vi.fn(),
  getSuggestions: vi.fn(),
  getAppSetup: vi.fn(),
  getRepoSource: vi.fn(),
  saveRepoSource: vi.fn(),
  getAuditOffer: vi.fn(),
  getItemKinds: vi.fn(),
  getItemPlaces: vi.fn(),
  getRunChanges: vi.fn(),
  getLiveState: vi.fn(),
  getLivePicture: vi.fn(),
  sendLiveClick: vi.fn(),
  sendLiveDrag: vi.fn(),
  sendLiveKeys: vi.fn(),
  startAppRun: vi.fn(),
  reassess: vi.fn(),
  stopAudit: vi.fn(),
}))
vi.setConfig({ testTimeout: 15_000 })

const m = vi.mocked(api)
const items: ChecklistItem[] = [1, 2].map((n) => ({ id: `i${n}`, guidelineId: 'g1', category: 'Privacy', text: `Text ${n}`, itemName: `Item ${n}`, severity: 'major' }))
const READY = 'Ready. An auditor on this project can run the check.'
const ADD_AUDITOR = 'Add an auditor to this project. Only an auditor can run the check.'
const SETUP_BUTTONS = /^(save|add|edit|remove|connect|check again|reconnect|sign in again|use other)/i
const signedOut = makeAccount({ connection: 'needs_reconnect', connectionNote: 'The app asks this account to log in.' })
const appRun = (over: Partial<RunView> = {}): RunView =>
  makeRun({ source: 'app', status: 'assessing', finishedAt: null, categoriesDone: 0, categoriesTotal: 2, checkedItemIds: ['i1', 'i2'], currentItemId: 'i1', ...over })

interface HarnessProps {
  role: UserRole
  locked?: boolean
  hasAuditor?: boolean
  publicPages?: boolean
}
function Harness({ role, locked = false, hasAuditor = true, publicPages }: HarnessProps) {
  const evidence = useEvidence('p1', { enabled: true })
  return (
    <MemoryRouter>
      <EvidencePanel projectId="p1" role={role} hasAuditor={hasAuditor} evidence={evidence} locked={locked} checklistItems={items} publicPagesEnabled={publicPages} />
    </MemoryRouter>
  )
}

const latest = (run: RunView | null) => m.getLatestRun.mockResolvedValue({ run, pages: [] })
const finished = (run: RunView) => {
  latest(run)
  m.getSuggestions.mockResolvedValue({ run, suggestions: [makeSuggestion({ itemId: 'i1', source: 'app' })], decisions: [] })
}

async function openAs(props: HarnessProps) {
  const user = userEvent.setup()
  render(<Harness {...props} />)
  await user.click(await screen.findByRole('button', { name: props.role === 'head_auditor' ? 'Open AI set-up' : 'Open AI evidence' }))
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull())
  return user
}
const buttonNames = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '')

beforeEach(() => {
  vi.resetAllMocks()
  useStore.setState({ authToken: null })
  m.getSources.mockResolvedValue({ source: null, permission: null })
  latest(null)
  m.getSuggestions.mockResolvedValue({ run: null, suggestions: [], decisions: [] })
  m.getAppSetup.mockResolvedValue(makeAppSetup())
  m.getRepoSource.mockResolvedValue({ repo: null })
  m.getRunChanges.mockResolvedValue({ changes: [] })
  m.getItemKinds.mockResolvedValue({ kinds: {} })
  m.getItemPlaces.mockResolvedValue({ places: {} })
  m.getAuditOffer.mockRejectedValue(new EvidenceApiError(404, 'Off.'))
  m.getLiveState.mockResolvedValue({ waiting: null })
  m.getLivePicture.mockResolvedValue(null)
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
  forgetItemKinds()
})

describe('the head auditor: sets up', () => {
  const head = (props: Partial<HarnessProps> = {}) => openAs({ role: 'head_auditor', ...props })

  it('has a bar and a drawer named AI set-up', async () => {
    await head()
    expect(screen.getByRole('region', { name: 'AI set-up' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'AI set-up' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close AI set-up' })).toBeInTheDocument()
    expect(screen.queryByText(/you choose an answer/)).toBeNull()
  })

  it('shows the form, and no "Ready", while nothing is set up', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ app: null, accounts: [], screens: null }))
    await head()
    expect(screen.getByLabelText('App address')).toBeEnabled()
    expect(screen.queryByText(READY)).toBeNull()
    expect(screen.queryByText(ADD_AUDITOR)).toBeNull()
  })

  it('says that an auditor can run the check once it is set up', async () => {
    await head()
    expect(screen.getByText(READY)).toBeInTheDocument()
  })

  it('says to add an auditor when the project has none', async () => {
    await head({ hasAuditor: false })
    expect(screen.getByText(ADD_AUDITOR)).toBeInTheDocument()
    expect(screen.queryByText(READY)).toBeNull()
  })

  it('has no picker, no Run and no Re-assess, even over a finished check', async () => {
    finished(makeRun({ source: 'app', checkedItemIds: ['i1', 'i2'] }))
    await head()
    expect(screen.queryAllByRole('checkbox')).toEqual([])
    expect(buttonNames().filter((name) => /run app check|re-assess|pick items|check only|audit this/i.test(name))).toEqual([])
  })

  it('shows neither the last result nor how many screens are saved', async () => {
    finished(makeRun({ source: 'app', checkedItemIds: ['i1', 'i2'] }))
    await head()
    expect(screen.getByText(READY)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /last run/i })).toBeNull()
    expect(screen.queryByText(/screens? saved/)).toBeNull()
  })

  it.each([
    [false, 'Ready'],
    [true, 'Audit locked · no new runs'],
  ])('says how the set-up is on the bar, not the last result (locked: %s)', async (locked, text) => {
    finished(makeRun({ source: 'app' }))
    await openAs({ role: 'head_auditor', locked })
    const bar = within(screen.getByRole('region', { name: 'AI set-up' }))
    expect(await bar.findByText(text)).toBeInTheDocument()
    expect(bar.queryByText(/Last run/)).toBeNull()
  })

  it('still says why the screens could not be saved', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ savingProblem: 'The screens could not be saved.' }))
    await head()
    expect(screen.getByText('The screens could not be saved.')).toBeInTheDocument()
  })

  it('can change each account and add one', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount(), { ...signedOut, id: 'a2', label: 'Adult 30' }] }))
    const user = await head()
    await user.click(screen.getByRole('button', { name: 'Edit set-up' }))
    for (const name of ['Check again Teen 15', 'Edit Teen 15', 'Remove Teen 15', 'Reconnect Adult 30', 'Add test account']) {
      expect(screen.getByRole('button', { name })).toBeEnabled()
    }
  })

  it('saves the code repository, without a Run', async () => {
    m.saveRepoSource.mockResolvedValue({ repo: { repoUrl: 'https://github.com/o/n', branch: null, updatedAt: '' } })
    const user = await head()
    await user.click(screen.getByRole('radio', { name: /code repository/i }))
    await user.type(await screen.findByLabelText('Repository address'), 'https://github.com/o/n')
    await user.click(screen.getByRole('button', { name: 'Save repository' }))
    expect(m.saveRepoSource).toHaveBeenCalledWith('p1', { repoUrl: 'https://github.com/o/n', branch: null })
    expect(await screen.findByText(READY)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check the code' })).toBeNull()
  })

  it('shows why the last check failed', async () => {
    latest(makeRun({ source: 'app', status: 'failed', error: 'The app could not be opened.' }))
    await head()
    expect(screen.getByText('The app could not be opened.')).toBeInTheDocument()
  })

  it('watches a running check', async () => {
    latest(appRun())
    m.getLivePicture.mockResolvedValue({ url: 'blob:picture', width: 1200, height: 600 })
    await head()
    expect(await screen.findByRole('img', { name: 'Live view of the app page' })).toBeInTheDocument()
    expect(screen.getByText('Live view · watching the check')).toBeInTheDocument()
    expect(screen.queryByText(READY)).toBeNull()
  })

  it('leaves a bot check to the auditor: nothing is sent', async () => {
    latest(appRun())
    m.getLiveState.mockResolvedValue({ waiting: { reason: 'Prove you are human.', secondsLeft: 200 } })
    m.getLivePicture.mockResolvedValue({ url: 'blob:picture', width: 1200, height: 600 })
    await head()
    expect(await screen.findByText('Waiting for the auditor')).toBeInTheDocument()
    expect(screen.getByText('An auditor on this project can clear this. SafetyAudit never solves it itself.')).toBeInTheDocument()
    expect(screen.queryByText('Waiting for you')).toBeNull()
    const picture = await screen.findByRole('img', { name: 'Live view of the app page' })
    fireEvent.pointerDown(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.pointerUp(picture, { clientX: 30, clientY: 15, pointerId: 1 })
    fireEvent.keyDown(picture, { key: 'Enter' })
    await Promise.resolve()
    for (const send of [m.sendLiveClick, m.sendLiveDrag, m.sendLiveKeys]) expect(send).not.toHaveBeenCalled()
  })

  it('can stop an audit of the whole checklist', async () => {
    latest(makeAudit())
    m.stopAudit.mockResolvedValue({ run: makeAudit({}, { stopping: true }) })
    const user = await head()
    await user.click(screen.getByRole('button', { name: /^stop/i }))
    expect(m.stopAudit).toHaveBeenCalledWith('p1', 'run-1')
  })

  it("says that the app's screens are being saved", async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ saving: true }))
    await head()
    expect(screen.getByText("Saving the app's screens…")).toBeInTheDocument()
  })

  it('shows whose accounts a project uses, and can use others', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ sharedFrom: { projectId: 'p9', title: 'Instagram audit' } }))
    const user = await head()
    await user.click(screen.getByRole('button', { name: 'Edit set-up' }))
    expect(screen.getByRole('link', { name: 'Instagram audit' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use other accounts for this project' }))
    expect(screen.getByRole('button', { name: 'Add test account' })).toBeEnabled()
  })

  it('can still connect accounts on a locked audit, and change nothing else', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [signedOut] }))
    await head({ locked: true })
    expect(screen.getByRole('button', { name: 'Reconnect Teen 15' })).toBeEnabled()
    for (const name of ['Edit Teen 15', 'Remove Teen 15', 'Add test account', 'Save app address']) expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(screen.queryByText(READY)).toBeNull()
  })

  it('says nothing about running on a locked audit that is set up', async () => {
    await head({ locked: true })
    expect(screen.queryByText(READY)).toBeNull()
  })

  it('never asks the server for what only an auditor may ask', async () => {
    await head()
    expect(m.getAuditOffer).not.toHaveBeenCalled()
    expect(m.getItemKinds).not.toHaveBeenCalled()
    expect(m.getItemPlaces).not.toHaveBeenCalled()
  })

  it('keeps only the permission of the public pages', async () => {
    await head({ publicPages: true })
    expect(screen.getByRole('checkbox', { name: /permission/i })).toBeEnabled()
    expect(screen.getByLabelText(/website links/i)).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Run assessment' })).toBeNull()
  })
})

describe('the auditor: runs', () => {
  const auditor = (props: Partial<HarnessProps> = {}) => openAs({ role: 'auditor', ...props })

  it('sees the address and the accounts, with nothing to change them', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount(), { ...signedOut, id: 'a2', label: 'Adult 30' }] }))
    await auditor()
    expect(screen.getByText('https://app.example')).toBeInTheDocument()
    expect(screen.getByText('Connected · checked 26 Dec')).toBeInTheDocument()
    expect(within(screen.getByText('Adult 30').closest('li')!).getByText('The app asks this account to log in.')).toBeInTheDocument()
    expect(screen.queryByLabelText('App address')).toBeNull()
    expect(buttonNames().filter((name) => SETUP_BUTTONS.test(name))).toEqual([])
  })

  it.each([
    ['no accounts', { accounts: [] }, 'Ask the head auditor to add a test account.'],
    ['only signed-out accounts', { accounts: [signedOut] }, 'Ask the head auditor to reconnect a test account.'],
  ])('says whom to ask with %s', async (_what, over, sentence) => {
    m.getAppSetup.mockResolvedValue(makeAppSetup(over))
    await auditor()
    expect(screen.getByText(sentence)).toBeInTheDocument()
    expect(screen.getAllByText(/^Ask the head auditor to/)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Run app check' })).toBeDisabled()
    expect(screen.queryByLabelText('App address')).toBeNull()
    expect(buttonNames().filter((name) => SETUP_BUTTONS.test(name))).toEqual([])
  })

  describe('items that need an account that is not connected', () => {
    const needs = { group: 'app' as const, part: null, why: null, lock: null, missing: ['a test account that is connected'] }
    const free = { ...needs, missing: [] }
    const ALL = 'Ask the head auditor to set up the test accounts these items need.'
    const SOME = "Some items need a test account that isn't set up yet. Ask the head auditor to set it up."

    it('says whom to ask when no item can be picked', async () => {
      m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount({ connection: 'not_connected' })] }))
      m.getItemPlaces.mockResolvedValue({ places: { i1: needs, i2: needs } } as never)
      await auditor()
      expect(await screen.findByText(ALL)).toBeInTheDocument()
      expect(screen.queryByText(SOME)).toBeNull()
      expect(screen.queryByText('Pick at least one item.')).toBeNull()
      expect(screen.getByRole('button', { name: 'Run app check' })).toBeDisabled()
    })

    it('says so beside the items that can be picked', async () => {
      m.getItemPlaces.mockResolvedValue({ places: { i1: needs, i2: free } } as never)
      await auditor()
      expect(await screen.findByText(SOME)).toBeInTheDocument()
      expect(screen.getByText('Pick at least one item.')).toBeInTheDocument()
    })

    it('says it once when there is no account at all', async () => {
      m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [] }))
      m.getItemPlaces.mockResolvedValue({ places: { i1: needs, i2: free } } as never)
      await auditor()
      expect(await screen.findByText(/Needs a test account/)).toBeInTheDocument()
      expect(screen.getAllByText(/[Aa]sk the head auditor to/)).toHaveLength(1)
    })
  })

  it('keeps the repository and the picked items when loading it again fails', async () => {
    m.getRepoSource.mockResolvedValue({ repo: { repoUrl: 'https://github.com/o/n', branch: null, updatedAt: '' } })
    const user = await auditor()
    await user.click(screen.getByRole('radio', { name: /code repository/i }))
    await user.click(await screen.findByRole('checkbox', { name: /Item 1/ }))
    m.getRepoSource.mockRejectedValue(new EvidenceApiError(500, 'Down.'))
    const before = m.getRepoSource.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Close AI evidence' }))
    await user.click(screen.getByRole('button', { name: 'Open AI evidence' }))
    await waitFor(() => expect(m.getRepoSource.mock.calls.length).toBeGreaterThan(before))
    await Promise.resolve()
    expect(await screen.findByRole('checkbox', { name: /Item 1/ })).toBeChecked()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows one note and no steps without a code repository', async () => {
    const user = await auditor()
    await user.click(screen.getByRole('radio', { name: /code repository/i }))
    expect(await screen.findByText("The head auditor hasn't set up the code repository yet. Ask them to add it, then come back here.")).toBeInTheDocument()
    expect(screen.queryByText('Set up')).toBeNull()
    expect(screen.queryByText('Items and run')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Check the code' })).toBeNull()
    expect(screen.queryByLabelText('Repository address')).toBeNull()
  })

  it('shows one note and no steps without an app address', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ app: null, accounts: [] }))
    await auditor()
    expect(await screen.findByText("The head auditor hasn't set up the app yet. Ask them to add it, then come back here.")).toBeInTheDocument()
    expect(screen.queryByText('Set up')).toBeNull()
    expect(screen.queryByText('Items and run')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Run app check' })).toBeNull()
    expect(screen.queryByLabelText('App address')).toBeNull()
  })

  it('sees the saved repository, without a form', async () => {
    m.getRepoSource.mockResolvedValue({ repo: { repoUrl: 'https://github.com/o/n', branch: 'dev', updatedAt: '' } })
    const user = await auditor()
    await user.click(screen.getByRole('radio', { name: /code repository/i }))
    expect(await screen.findByText('https://github.com/o/n')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit set-up' })).toBeNull()
    expect(screen.queryByLabelText('Repository address')).toBeNull()
  })

  it('sees a repository that was saved meanwhile once the drawer is opened again', async () => {
    const user = await auditor()
    await user.click(screen.getByRole('radio', { name: /code repository/i }))
    expect(await screen.findByText("The head auditor hasn't set up the code repository yet. Ask them to add it, then come back here.")).toBeInTheDocument()
    m.getRepoSource.mockResolvedValue({ repo: { repoUrl: 'https://github.com/o/n', branch: null, updatedAt: '' } })
    await user.click(screen.getByRole('button', { name: 'Close AI evidence' }))
    await user.click(screen.getByRole('button', { name: 'Open AI evidence' }))
    expect(await screen.findByText('https://github.com/o/n')).toBeInTheDocument()
  })

  it('runs the picked items, while another account is signed out', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount(), { ...signedOut, id: 'a2', label: 'Adult 30' }] }))
    m.startAppRun.mockResolvedValue({ run: appRun() })
    const user = await auditor()
    await user.click(await screen.findByRole('checkbox', { name: /Item 1/ }))
    await user.click(screen.getByRole('button', { name: 'Run app check' }))
    expect(m.startAppRun).toHaveBeenCalledWith('p1', ['i1'])
  })

  it('says that only the head auditor can change shared accounts, without a link', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ sharedFrom: { projectId: 'p9', title: 'Instagram audit' } }))
    await auditor()
    expect(screen.getByText('This project uses the test accounts of another project. Only the head auditor can connect or change them.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText(/Instagram audit/)).toBeNull()
  })

  it('can re-assess a finished check', async () => {
    const run = makeRun({ source: 'app', checkedItemIds: ['i1', 'i2'] })
    finished(run)
    m.reassess.mockResolvedValue({ run })
    const user = await auditor()
    await user.click(screen.getByRole('button', { name: 'Re-assess all checked items' }))
    expect(m.reassess).toHaveBeenCalledWith('p1', 'run-1', 'all')
  })

  it('is asked to clear a bot check', async () => {
    latest(appRun())
    m.getLiveState.mockResolvedValue({ waiting: { reason: 'Prove you are human.', secondsLeft: 200 } })
    await auditor()
    expect(await within(screen.getByRole('dialog')).findByText('Waiting for you')).toBeInTheDocument()
    // The button in the page's top row says so too, for when the drawer is closed.
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Open AI evidence' })).toHaveAccessibleDescription('Waiting for you')
  })

  it('still sees the accounts of a locked audit, with no Run or Re-assess', async () => {
    finished(makeRun({ source: 'app', checkedItemIds: ['i1', 'i2'] }))
    await auditor({ locked: true })
    expect(screen.getByText('Teen 15')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /last run/i })).toBeInTheDocument()
    expect(buttonNames().filter((name) => /run app check|re-assess/i.test(name))).toEqual([])
  })
})
