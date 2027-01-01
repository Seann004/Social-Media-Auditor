import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WholeDocumentStart, { WholeDocumentProgress } from '../../../../../src/features/generator/components/WholeDocumentStart'

describe('WholeDocumentStart', () => {
  it('shows the file, pages and estimated cost, and starts on click', async () => {
    const onStart = vi.fn()
    render(<WholeDocumentStart fileName="EDPB 2.0.pdf" pages={64} chars={213_000} estimateUsd={0.38} onStart={onStart} busy={false} />)
    expect(screen.getByText('EDPB 2.0.pdf')).toBeInTheDocument()
    expect(screen.getByText(/64 pages/)).toBeInTheDocument()
    expect(screen.getByText('Estimated cost: about $0.38')).toBeInTheDocument()
    expect(screen.getByText("Claude lists the document's requirements, then writes and reviews one check for each. This can take several minutes.")).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('disables the Start button while busy', () => {
    render(<WholeDocumentStart fileName="a.pdf" pages={1} chars={10} estimateUsd={0.01} onStart={vi.fn()} busy />)
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
  })

  it('in Quick draft mode says no Claude key is set, shows no cost and starts the Quick draft', async () => {
    const onStart = vi.fn()
    render(<WholeDocumentStart fileName="a.pdf" pages={1} chars={10} estimateUsd={0.01} onStart={onStart} busy={false} mode="quick" />)
    expect(screen.queryByText(/Estimated cost/)).toBeNull()
    expect(screen.getByText(/No Claude key is set on the server/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start (Quick draft)' }))
    expect(onStart).toHaveBeenCalledTimes(1)
  })
})

describe('WholeDocumentProgress', () => {
  const NOW = Date.parse('2027-01-01T10:03:00.000Z')
  const STARTED = NOW - 171_000 // 2:51 so far
  const reading = { step: 'reading' as const, stepStartedAt: new Date(NOW).toISOString(), partsDone: 2, partsTotal: 4, inParts: true }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the step, a readable progress bar, the time so far and the time left', () => {
    render(<WholeDocumentProgress startedAt={STARTED} progress={reading} chars={200_000} />)
    expect(screen.getByText('Reading the guideline: 2 of 4 parts done')).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: 'Reading the guideline: 2 of 4 parts done' })
    expect(bar).toHaveAttribute('aria-valuenow', '26')
    expect(screen.getByText(/2:51 so far/)).toBeInTheDocument()
    expect(screen.getByText(/about 8 min left/)).toBeInTheDocument()
  })

  it('ticks done steps and marks the current one', () => {
    render(<WholeDocumentProgress startedAt={STARTED} progress={{ ...reading, step: 'merging', partsDone: 4 }} chars={200_000} />)
    const steps = screen.getAllByRole('listitem')
    expect(steps.map((li) => li.textContent)).toEqual(['Find sections', 'Read', 'Merge repeats', 'Write checks', 'Review'])
    expect(steps[0]).toHaveAttribute('data-state', 'done')
    expect(steps[1]).toHaveAttribute('data-state', 'done')
    expect(steps[2]).toHaveAttribute('data-state', 'current')
    expect(steps[2]).toHaveAttribute('aria-current', 'step')
    expect(steps[3]).toHaveAttribute('data-state', 'waiting')
  })

  it("leaves out Find sections and Merge repeats for a short document", () => {
    render(<WholeDocumentProgress startedAt={STARTED} progress={{ ...reading, partsDone: 0, partsTotal: 1, inParts: false }} chars={30_000} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Read', 'Write checks', 'Review'])
  })

  it('keeps the note about leaving the page', () => {
    render(<WholeDocumentProgress startedAt={STARTED} chars={200_000} />)
    expect(screen.getByText('Starting…')).toBeInTheDocument()
    expect(screen.getByText(/choose the same PDF and press Start again/)).toBeInTheDocument()
  })
})
