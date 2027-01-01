import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../../src/features/evidence/api'
import { useStore } from '../../../../../src/store/useStore'
import { makeAccount, makeAppSetup, makeAudit, makeAuditOffer, makeItemPlace, makeRun } from '../../../../../src/features/evidence/testFixtures'
import type { RunView } from '../../../../../src/features/evidence/types'
import { useEvidence } from '../../../../../src/features/evidence/useEvidence'
import { forgetItemKinds } from '../../../../../src/features/evidence/useItemKinds'
import type { ChecklistItem } from '../../../../../src/types'
import EvidencePanel from '../../../../../src/features/evidence/components/EvidencePanel'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../src/features/evidence/api')>()
  return {
    ...actual,
    getSources: vi.fn(),
    reassess: vi.fn(),
    getLatestRun: vi.fn(),
    getSuggestions: vi.fn(),
    getAppSetup: vi.fn(),
    startAppRun: vi.fn(),
    getRunChanges: vi.fn(),
    getItemKinds: vi.fn(),
    getAuditOffer: vi.fn(),
    getItemPlaces: vi.fn(),
    startAudit: vi.fn(),
    stopAudit: vi.fn(),
    getLiveState: vi.fn(),
    getLivePicture: vi.fn(),
  }
})
vi.setConfig({ testTimeout: 15_000 })

const m = vi.mocked(api)
const items: ChecklistItem[] = [1, 2, 3].map((n) => ({ id: `i${n}`, guidelineId: 'g1', category: 'Privacy', text: `Text ${n}`, itemName: `Item ${n}`, severity: 'major' }))
const START = { name: 'Audit this checklist' }

function Harness({ locked = false, role = 'auditor' }: { locked?: boolean; role?: 'auditor' | 'head_auditor' }) {
  const evidence = useEvidence('p1', { enabled: true })
  return <EvidencePanel hasAuditor projectId="p1" role={role} evidence={evidence} locked={locked} checklistItems={items} />
}

const latest = (run: RunView | null) => m.getLatestRun.mockResolvedValue({ run, pages: [] })
const result = (run: RunView) => {
  latest(run)
  m.getSuggestions.mockResolvedValue({ run, suggestions: [], decisions: [] })
}

async function open(locked = false, role: 'auditor' | 'head_auditor' = 'auditor') {
  const user = userEvent.setup()
  render(<Harness locked={locked} role={role} />)
  await user.click(await screen.findByRole('button', { name: /^Open AI/ }))
  return user
}

beforeEach(() => {
  vi.resetAllMocks()
  useStore.setState({ authToken: null })
  m.getSources.mockResolvedValue({ source: null, permission: null })
  latest(null)
  m.getSuggestions.mockResolvedValue({ run: null, suggestions: [], decisions: [] })
  m.getAppSetup.mockResolvedValue(makeAppSetup())
  m.getRunChanges.mockResolvedValue({ changes: [] })
  m.getItemKinds.mockResolvedValue({ kinds: {} })
  m.getItemPlaces.mockResolvedValue({ places: {} })
  m.getAuditOffer.mockResolvedValue(makeAuditOffer())
  m.getLiveState.mockResolvedValue({ waiting: null })
  m.getLivePicture.mockResolvedValue(null)
  forgetItemKinds()
})

describe('before an audit', () => {
  it('shows the saved screens, the items and the price, and starts it', async () => {
    m.startAudit.mockResolvedValue({ run: makeAudit() })
    const user = await open()
    expect(await screen.findByText('122 items · about $5–13 · stops at $15')).toBeInTheDocument()
    expect(screen.getByText('84 screens saved 26 Dec')).toBeInTheDocument()
    latest(makeAudit())
    await user.click(screen.getByRole('button', START))
    expect(m.startAudit).toHaveBeenCalledWith('p1', 'all')
    expect(await screen.findByText('48 of 122 done · 31 answered · 17 need a closer look')).toBeInTheDocument()
    expect(screen.queryByRole('button', START)).toBeNull()
  })

  it('says that the screens are being saved, and why the last saving left something out', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ screens: null, saving: true, savingProblem: 'Old problem.' }))
    await open()
    expect(await screen.findByText("Saving the app's screens…")).toBeInTheDocument()
    expect(screen.queryByText('Old problem.')).toBeNull()
  })

  it('shows the problem of the last saving once it is over', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ savingProblem: '"Teen 15" was stopped by a bot check.' }))
    await open()
    expect(await screen.findByText('"Teen 15" was stopped by a bot check.')).toBeInTheDocument()
  })

  it('shows no amount with the free AI', async () => {
    m.getAuditOffer.mockResolvedValue(makeAuditOffer({ estimate: null, limitUsd: null }))
    await open()
    expect(await screen.findByText('122 items')).toBeInTheDocument()
    expect(screen.queryByText(/\$/)).toBeNull()
  })

  it('is off, with the reason, when it cannot start', async () => {
    m.getAuditOffer.mockResolvedValue(makeAuditOffer({ ready: false, reason: 'Connect a test account first.' }))
    await open()
    const reason = await screen.findByText('Connect a test account first.')
    const button = screen.getByRole('button', START)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-describedby', reason.id)
  })

  it('is off while another run goes on', async () => {
    latest(makeRun({ source: 'app', status: 'assessing', finishedAt: null }))
    await open()
    expect(await screen.findByRole('button', START)).toBeDisabled()
    expect(screen.getByText('A run is already in progress.')).toBeInTheDocument()
  })

  it('has no button on a locked audit', async () => {
    await open(true)
    expect(await screen.findByText('This audit is locked, so no runs can start.')).toBeInTheDocument()
    expect(screen.queryByRole('button', START)).toBeNull()
  })

  it("shows the server's refusal", async () => {
    m.startAudit.mockRejectedValue(new EvidenceApiError(409, 'Another project is using these accounts. Try again in a moment.'))
    const user = await open()
    await user.click(await screen.findByRole('button', START))
    expect(await screen.findByRole('alert')).toHaveTextContent('Another project is using these accounts. Try again in a moment.')
  })

  it('can be asked for again when the offer cannot be loaded', async () => {
    m.getAuditOffer.mockRejectedValueOnce(new EvidenceApiError(500, 'Something went wrong on the server.'))
    const user = await open()
    expect(await screen.findByText('Something went wrong on the server.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', START)).toBeEnabled()
  })

  it('is not offered while the server has it switched off', async () => {
    m.getAuditOffer.mockRejectedValue(new EvidenceApiError(404, 'That was not found.'))
    await open()
    expect(await screen.findByRole('button', { name: 'Pick items' })).toBeInTheDocument()
    expect(screen.queryByText('That was not found.')).toBeNull()
    expect(screen.queryByRole('button', START)).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Whole checklist' })).toBeNull()
    expect(screen.getByText('84 screens saved 26 Dec')).toBeInTheDocument()
  })
})

describe('picking items while whole-checklist audits are off', () => {
  beforeEach(() => {
    m.getAuditOffer.mockRejectedValue(new EvidenceApiError(404, 'Switched off.'))
  })
  const fold = (name: string) => screen.findByRole('button', { name })

  it('shows the items at once, folds them to one line after Run, and opens them again on a click', async () => {
    m.startAppRun.mockResolvedValue({ run: makeRun({ source: 'app', status: 'queued' }) })
    const user = await open()
    expect(await fold('Pick items')).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('checkbox', { name: 'Item 1' }))
    await user.click(screen.getByRole('checkbox', { name: 'Item 3' }))
    await user.click(screen.getByRole('button', { name: /run app check/i }))
    const line = await fold('2 items picked')
    expect(line).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('checkbox', { name: 'Item 1' })).toBeNull()
    await user.click(line)
    expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeChecked()
  })

  it('stays open when the run is refused, with the reason', async () => {
    m.startAppRun.mockRejectedValue(new EvidenceApiError(409, 'Connect a test account first.'))
    const user = await open()
    await user.click(await screen.findByRole('checkbox', { name: 'Item 1' }))
    await user.click(screen.getByRole('button', { name: /run app check/i }))
    expect(await screen.findByText('Connect a test account first.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeChecked()
  })

  it('is folded when the page is opened during a run', async () => {
    latest(makeRun({ source: 'app', status: 'assessing', finishedAt: null }))
    await open()
    expect(await fold('Pick items')).toHaveAttribute('aria-expanded', 'false')
  })

  it('still shows an audit that is running, with Stop', async () => {
    latest(makeAudit())
    await open()
    expect(await screen.findByText('The whole checklist is being audited. How far it is shows at the top.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })

  it('locks what cannot be picked, and says what it needs', async () => {
    m.getItemPlaces.mockResolvedValue({ places: { i1: makeItemPlace({ missing: ["an adult's account"] }) } })
    await open()
    const box = await screen.findByRole('checkbox', { name: 'Item 1' })
    await waitFor(() => expect(box).toBeDisabled())
    expect(box).toHaveAccessibleDescription("Needs an adult's account")
  })

  it('locks nothing when it cannot be read what can be picked: the server refuses it anyway', async () => {
    m.getItemPlaces.mockRejectedValue(new EvidenceApiError(500, 'Something went wrong on the server.'))
    await open()
    expect(await screen.findByRole('checkbox', { name: 'Item 1' })).toBeEnabled()
    expect(screen.queryByText('Something went wrong on the server.')).toBeNull()
  })
})

describe('checking only some items', () => {
  it('is folded, and works as before once opened', async () => {
    m.startAppRun.mockResolvedValue({ run: makeRun({ source: 'app', status: 'queued' }) })
    const user = await open()
    const fold = await screen.findByRole('button', { name: 'Check only some items' })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('checkbox', { name: 'Item 1' })).toBeNull()
    expect(screen.queryByRole('button', { name: /run app check/i })).toBeNull()
    await user.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('checkbox', { name: 'Item 2' }))
    await user.click(screen.getByRole('button', { name: /run app check/i }))
    expect(m.startAppRun).toHaveBeenCalledWith('p1', ['i2'])
  })
})

describe('while an audit goes on', () => {
  it('shows how far it is, can be stopped, and shows no live view', async () => {
    latest(makeAudit())
    m.stopAudit.mockResolvedValue(undefined)
    const user = await open()
    const progress = await screen.findByRole('region', { name: 'Audit of the whole checklist' })
    expect(within(progress).getByText('It goes on if you close this page.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Live view' })).toBeNull()
    expect(screen.getByText('The whole checklist is being audited. How far it is shows at the top.')).toBeInTheDocument()
    latest(makeAudit({}, { stopping: true }))
    await user.click(within(progress).getByRole('button', { name: 'Stop' }))
    expect(m.stopAudit).toHaveBeenCalledWith('p1', 'run-1')
    expect(await within(progress).findByText('Stopping…')).toBeInTheDocument()
    expect(within(progress).queryByRole('button', { name: 'Stop' })).toBeNull()
  })

  it('says so when it could not be stopped', async () => {
    latest(makeAudit())
    m.stopAudit.mockRejectedValue(new EvidenceApiError(0, 'Could not reach the server. Check your connection and try again.'))
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.')
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
  })
})

describe('after an audit', () => {
  const ended = makeAudit({ status: 'partial', finishedAt: '2026-12-27T10:00:00.000Z', uncheckedItemIds: ['i2', 'i3'], error: '14 items are left.' }, { waiting: 0 })

  it('offers what is left, and no Re-assess', async () => {
    result(ended)
    m.getAuditOffer.mockResolvedValue(makeAuditOffer({ unfinished: 14 }))
    m.startAudit.mockResolvedValue({ run: makeAudit() })
    const user = await open()
    const rest = await screen.findByRole('button', { name: 'Audit the 14 left' })
    expect(screen.getByRole('button', START)).toBeEnabled()
    expect(screen.queryByRole('button', { name: /re-assess/i })).toBeNull()
    await user.click(rest)
    expect(m.startAudit).toHaveBeenCalledWith('p1', 'unfinished')
  })

  it('folds the list of what was not checked', async () => {
    result(ended)
    await open()
    const list = (await screen.findByText('2 items not checked')).closest('details')!
    expect(list).not.toHaveAttribute('open')
    expect(within(list).getByText('Item 2')).toBeInTheDocument()
  })

  it('asks for the offer again when the audit ends', async () => {
    latest(makeAudit())
    await open()
    await waitFor(() => expect(m.getAuditOffer).toHaveBeenCalled())
    const before = m.getAuditOffer.mock.calls.length
    m.getAuditOffer.mockResolvedValue(makeAuditOffer({ unfinished: 14 }))
    result(ended)
    await act(async () => { await new Promise((done) => setTimeout(done, 3200)) })
    expect(m.getAuditOffer.mock.calls.length).toBeGreaterThan(before)
    expect(await screen.findByRole('button', { name: 'Audit the 14 left' })).toBeInTheDocument()
  })
})

describe('the test accounts while the screens are saved', () => {
  it('can be connected, but not checked, and says why', async () => {
    m.getAppSetup.mockResolvedValue(
      makeAppSetup({ saving: true, accounts: [makeAccount(), makeAccount({ id: 'a2', label: 'Adult 30', connection: 'not_connected', connectionCheckedAt: null })] }),
    )
    const user = await open(false, 'head_auditor')
    await user.click(await screen.findByRole('button', { name: 'Edit set-up' }))
    const check = screen.getByRole('button', { name: 'Check again Teen 15' })
    expect(check).toBeDisabled()
    expect(check).toHaveAccessibleDescription("The app's screens are being saved. You can check this account once that's finished.")
    expect(screen.getByRole('button', { name: 'Connect Adult 30' })).toBeEnabled()
  })

  it('offers to sign in again when only a person confirmed the sign-in', async () => {
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount({ connectionNote: "Confirmed by a person. SafetyAudit couldn't check it itself." }), makeAccount({ id: 'a2', label: 'Adult 30' })] }))
    const user = await open(false, 'head_auditor')
    await user.click(await screen.findByRole('button', { name: 'Edit set-up' }))
    expect(screen.getByRole('button', { name: 'Sign in again Teen 15' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Sign in again Adult 30' })).toBeNull()
  })
})
