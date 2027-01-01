import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../../src/features/evidence/api'
import { useStore } from '../../../../../src/store/useStore'
import { makeAccount, makeAppSetup, makeRun, makeSuggestion, makeAuditOffer } from '../../../../../src/features/evidence/testFixtures'
import { useEvidence } from '../../../../../src/features/evidence/useEvidence'
import type { ChecklistItem } from '../../../../../src/types'
import EvidencePanel from '../../../../../src/features/evidence/components/EvidencePanel'

vi.mock('../../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../src/features/evidence/api')>()
  return {
    ...actual,
    getSources: vi.fn(),
    getLatestRun: vi.fn(),
    getSuggestions: vi.fn(),
    getAppSetup: vi.fn(),
    getAuditOffer: vi.fn(async () => makeAuditOffer()),
    getRepoSource: vi.fn(),
    getRunChanges: vi.fn(),
  }
})

const m = {
  getSources: vi.mocked(api.getSources),
  getLatestRun: vi.mocked(api.getLatestRun),
  getSuggestions: vi.mocked(api.getSuggestions),
  getAppSetup: vi.mocked(api.getAppSetup),
  getRepoSource: vi.mocked(api.getRepoSource),
  getRunChanges: vi.mocked(api.getRunChanges),
}

const item = (n: number): ChecklistItem => ({ id: `i${n}`, guidelineId: 'g1', category: 'Privacy', text: `Text ${n}`, itemName: `Item ${n}`, severity: 'major' })
const items = [item(1), item(2), item(3)]

const ready = makeAppSetup()

function Harness({ locked = false, role = 'auditor' }: { locked?: boolean; role?: 'auditor' | 'head_auditor' }) {
  const evidence = useEvidence('p1', { enabled: true })
  return <EvidencePanel hasAuditor projectId="p1" role={role} evidence={evidence} locked={locked} checklistItems={items} />
}

const bar = () => screen.getByRole('region', { name: 'AI evidence assessment' })
const openButton = () => screen.getByRole('button', { name: 'Open AI evidence' })

beforeEach(() => {
  useStore.setState({ authToken: null })
  Object.values(m).forEach((fn) => fn.mockReset())
  m.getSources.mockResolvedValue({ source: null, permission: null })
  m.getLatestRun.mockResolvedValue({ run: null, pages: [] })
  m.getSuggestions.mockResolvedValue({ run: null, suggestions: [], decisions: [] })
  m.getAppSetup.mockResolvedValue(ready)
  m.getRepoSource.mockResolvedValue({ repo: null })
  m.getRunChanges.mockResolvedValue({ changes: [] })
})

/** What the button says beside its name, once the set-up and the last result have loaded. */
const says = async (text: string) => waitFor(() => expect(openButton()).toHaveAccessibleDescription(text))

describe('the AI evidence button, for an auditor', () => {
  it('says "Needs setup" when no address is saved, or no account is connected', async () => {
    m.getAppSetup.mockResolvedValue({ ...ready, app: null })
    const { unmount } = render(<Harness />)
    await says('Needs setup')
    unmount()
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount({ connection: 'not_connected' })] }))
    render(<Harness />)
    await says('Needs setup')
  })

  it('says "Needs reconnect" when the app signed out the last connected account, also after an earlier result', async () => {
    const run = makeRun({ source: 'app' })
    m.getLatestRun.mockResolvedValue({ run, pages: [] })
    m.getSuggestions.mockResolvedValue({ run, suggestions: [makeSuggestion({ itemId: 'i1' })], decisions: [] })
    m.getAppSetup.mockResolvedValue(makeAppSetup({ accounts: [makeAccount({ connection: 'needs_reconnect' })] }))
    render(<Harness />)
    await says('Needs reconnect')
  })

  it('shows a spinner and the item being checked while a run is going', async () => {
    m.getLatestRun.mockResolvedValue({
      run: makeRun({ source: 'app', status: 'assessing', finishedAt: null, currentItemId: 'i2', categoriesDone: 1, categoriesTotal: 3 }),
      pages: [],
    })
    render(<Harness />)
    await says('Checking Item 2 · 2 of 3')
    expect(openButton().querySelector('.animate-spin')).not.toBeNull()
  })

  it('says nothing more when all is ready, after a result, or on a locked audit', async () => {
    const run = makeRun({ source: 'app' })
    m.getLatestRun.mockResolvedValue({ run, pages: [] })
    m.getSuggestions.mockResolvedValue({ run, suggestions: [makeSuggestion({ itemId: 'i1' })], decisions: [] })
    const { rerender } = render(<Harness />)
    await says('')
    rerender(<Harness locked />)
    await says('')
    expect(within(bar()).queryByText(/Last run|locked/)).toBeNull()
  })

  it('gives the reason in place of the button when the AI checks cannot be used', async () => {
    m.getLatestRun.mockRejectedValue(new api.EvidenceApiError(503, 'The AI checks are switched off.'))
    render(<Harness />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The AI checks are switched off.')
    expect(screen.queryByRole('button', { name: 'Open AI evidence' })).toBeNull()
  })

  it('leaves the head auditor the set-up bar, with the source and how the set-up is', async () => {
    render(<Harness role="head_auditor" />)
    const setup = within(screen.getByRole('region', { name: 'AI set-up' }))
    expect(await setup.findByText('Ready')).toBeInTheDocument()
    expect(setup.getByText('App')).toBeInTheDocument()
    expect(setup.getByRole('button', { name: 'About the AI set-up' })).toBeInTheDocument()
  })
})

describe('EvidenceDrawer', () => {
  it('starts closed: nothing auto-opens', async () => {
    render(<Harness />)
    await screen.findByRole('button', { name: 'Open AI evidence' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens as a non-modal dialog named "AI evidence assessment", moving focus inside', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(openButton())
    const dialog = screen.getByRole('dialog', { name: 'AI evidence assessment' })
    expect(dialog).toHaveAttribute('aria-modal', 'false')
    expect(openButton()).toHaveAttribute('aria-expanded', 'true')
    expect(openButton()).toHaveAttribute('aria-controls', dialog.id)
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement))
    expect(within(dialog).getByText('The AI only suggests. Nothing is answered until you choose an answer.')).toBeInTheDocument()
    // The old panel content lives inside the drawer.
    expect(within(dialog).getByRole('radio', { name: 'App (test accounts)' })).toBeChecked()
  })

  it('closes on Escape and gives focus back to "Open AI evidence"', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(openButton())
    await waitFor(() => expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(openButton()).toHaveFocus()
  })

  it('closes with the ✕ button and gives focus back', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(openButton())
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close AI evidence' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(openButton()).toHaveFocus()
  })

  it('dims the page behind with a grey backdrop at every width, and a click on it closes the drawer', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness />)
    await screen.findByRole('button', { name: 'Open AI evidence' })
    expect(container.querySelector('[data-drawer-backdrop]')).toBeNull()
    await user.click(openButton())
    const backdrop = container.querySelector('[data-drawer-backdrop]')!
    expect(backdrop).not.toBeNull()
    expect(backdrop.className).not.toMatch(/(^|\s)lg:hidden(\s|$)/)
    expect(backdrop.className).toMatch(/(^|\s)bg-slate-900\/40(\s|$)/)
    await user.click(backdrop as HTMLElement)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('is half the window wide on desktop and covers most of a narrow screen', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(openButton())
    const classes = screen.getByRole('dialog').className.split(/\s+/)
    expect(classes).toEqual(expect.arrayContaining(['fixed', 'right-0', 'w-[92vw]', 'lg:w-[50vw]', 'lg:max-w-none']))
    expect(classes).not.toContain('lg:w-[440px]')
  })

  it('keeps picked items while it is closed and opened again', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(openButton())
    await user.click(await screen.findByRole('button', { name: 'Check only some items' }))
    await user.click(await screen.findByRole('checkbox', { name: 'Item 2' }))
    await user.keyboard('{Escape}')
    await user.click(openButton())
    expect(screen.getByRole('checkbox', { name: 'Item 2' })).toBeChecked()
  })
})
