import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import EvidencePanel from '../../../../../src/features/evidence/components/EvidencePanel'
import { makeAccount, makeAppSetup, makeRun, makeAuditOffer } from '../../../../../src/features/evidence/testFixtures'
import type { RunView } from '../../../../../src/features/evidence/types'
import type { UseEvidenceResult } from '../../../../../src/features/evidence/useEvidence'
import { forgetItemKinds } from '../../../../../src/features/evidence/useItemKinds'
import { useStore } from '../../../../../src/store/useStore'
import type { ChecklistItem } from '../../../../../src/types'

/** What a run finds out about a test account shows in the panel by itself: the notice in the bell says to press Reconnect here. */
vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../src/features/evidence/api')>()
  return { ...actual, getSources: vi.fn(), getAppSetup: vi.fn(),
    getAuditOffer: vi.fn(async () => makeAuditOffer()), getItemKinds: vi.fn(), getRunChanges: vi.fn() }
})
const getAppSetup = vi.mocked(api.getAppSetup)

const CONNECTED = makeAppSetup({ accounts: [makeAccount()] })
const SIGNED_OUT = makeAppSetup({ accounts: [makeAccount({ connection: 'needs_reconnect', connectionNote: 'The app asks this account to log in.' })] })
const ITEMS: ChecklistItem[] = ['i1', 'i2'].map((id) => ({ id, guidelineId: 'g1', category: 'Privacy', text: `Text ${id}`, itemName: `Item ${id}`, severity: 'high' }))
const running = makeRun({ source: 'app', status: 'assessing', currentItemId: 'i1', currentStep: 2, checkedItemIds: ['i1', 'i2'], finishedAt: null })

const evidenceWith = (run: RunView | null): UseEvidenceResult => ({
  run,
  pages: [],
  resultRun: null,
  suggestionsByItem: new Map(),
  decisionsByItem: new Map(),
  loading: false,
  error: null,
  refresh: async () => undefined,
})
const panel = (run: RunView | null) => <EvidencePanel hasAuditor projectId="p1" role="head_auditor" evidence={evidenceWith(run)} locked={false} checklistItems={ITEMS} />

/** Renders the panel with its drawer open, once the accounts have loaded. */
async function openWith(run: RunView | null) {
  const view = render(panel(run))
  await userEvent.click(await screen.findByRole('button', { name: /^Open AI/ }))
  await waitFor(() => expect(screen.getAllByText(/1 account connected/).length).toBeGreaterThan(0))
  return view
}

beforeEach(() => {
  useStore.setState({ authToken: null })
  vi.mocked(api.getSources).mockResolvedValue({ source: null, permission: null })
  vi.mocked(api.getItemKinds).mockResolvedValue({ kinds: {} })
  vi.mocked(api.getRunChanges).mockResolvedValue({ changes: [] })
  getAppSetup.mockReset().mockResolvedValue(CONNECTED)
  forgetItemKinds()
})

describe('the test accounts while a run goes on', () => {
  it.each([
    ['goes on to its next item', { currentItemId: 'i2' }],
    ['has ended', { status: 'completed', currentItemId: null }],
  ] as const)('are loaded again once the run %s, so that a signed-out account can be reconnected at once', async (_when, over) => {
    const view = await openWith(running)
    getAppSetup.mockResolvedValue(SIGNED_OUT)
    view.rerender(panel({ ...running, ...over }))
    expect(await screen.findByRole('button', { name: /^Reconnect/ })).toBeInTheDocument()
    expect(screen.getAllByText(/Needs reconnect/).length).toBeGreaterThan(0)
  })

  it('are not loaded again for every step, nor when the last run arrives just after the page opened', async () => {
    const view = await openWith(null)
    view.rerender(panel(running))
    view.rerender(panel({ ...running, currentStep: 3 }))
    view.rerender(panel({ ...running, currentStep: 4 }))
    await waitFor(() => expect(screen.getAllByText(/step 4/).length).toBeGreaterThan(0))
    expect(getAppSetup).toHaveBeenCalledTimes(1)
  })
})
