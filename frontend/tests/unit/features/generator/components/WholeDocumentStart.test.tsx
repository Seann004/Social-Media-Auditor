import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import WholeDocumentStart from '../../../../../src/features/generator/components/WholeDocumentStart'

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
