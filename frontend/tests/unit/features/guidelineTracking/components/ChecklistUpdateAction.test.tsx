import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import ChecklistUpdateAction from '../../../../../src/features/guidelineTracking/components/ChecklistUpdateAction'
import type { ChecklistUpdateJob, ChecklistVersionList, ChecklistVersionSummary } from '../../../../../src/features/guidelineTracking/types'
import { updateJob, version } from '../sample'

const summary = (basedOn: ChecklistVersionSummary['basedOn']): ChecklistVersionSummary => ({
  id: 'c1', number: '1.0', createdAt: '2026-12-01T00:00:00Z', createdBy: null, basedOn, restoredFrom: null, itemCount: 2, changes: null,
})
const madeFrom = (versionNo: number, deleted = false): ChecklistVersionList => ({ versions: [summary({ versionNo, label: null, deleted })], draft: null, next: '1.1' })
const NONE: ChecklistVersionList = { versions: [], draft: null, next: '1.0' }

function open({ list = madeFrom(1), job = null, isAdmin = true, pdfs = [version(2), version(1)] }: { list?: ChecklistVersionList; job?: ChecklistUpdateJob | null; isAdmin?: boolean; pdfs?: ReturnType<typeof version>[] } = {}) {
  const onOpen = vi.fn()
  const { container } = render(
    <MemoryRouter><ChecklistUpdateAction guidelineId="G1" pdfs={pdfs} list={list} job={job} isAdmin={isAdmin} onOpen={onOpen} /></MemoryRouter>,
  )
  return { onOpen, container }
}

describe('what the newest PDF says about its checklist', () => {
  it('offers to create a checklist when there is none', async () => {
    const { onOpen } = open({ list: NONE })
    await userEvent.click(screen.getByRole('button', { name: 'Create checklist' }))
    expect(onOpen).toHaveBeenCalledWith('create')
  })

  it.each([
    ['an earlier PDF', madeFrom(1)],
    ['a deleted PDF', madeFrom(2, true)],
    ['an unknown PDF', { versions: [summary(null)], draft: null, next: '1.1' }],
  ])('offers an update when the checklist was made from %s', async (_, list) => {
    const { onOpen } = open({ list })
    await userEvent.click(screen.getByRole('button', { name: 'Update checklist with AI' }))
    expect(onOpen).toHaveBeenCalledWith('update')
  })

  it('says that it runs', () => {
    open({ job: updateJob() })
    expect(screen.getByText(/Update running/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('leads to the review', () => {
    open({ job: updateJob({ status: 'review' }) })
    expect(screen.getByRole('link', { name: 'Review changes' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })

  it('says that the checklist is made from it', () => {
    open({ list: madeFrom(2), job: updateJob({ status: 'saved' }) })
    expect(screen.getByText('Checklist made from this version')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says that nothing had to change, only for the PDF that was checked', async () => {
    const { onOpen } = open({ job: updateJob({ status: 'nothing_changed' }) })
    expect(screen.getByText('Checked, nothing to change')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(onOpen).toHaveBeenCalledWith('update')
  })

  it('offers the update again when the checklist is made from another PDF than the one that was checked', () => {
    open({ list: madeFrom(1), job: updateJob({ status: 'nothing_changed', from: { id: 'v2', versionNo: 2, label: null }, to: { id: 'v3', versionNo: 3, label: null } }), pdfs: [version(3), version(2), version(1)] })
    expect(screen.queryByText('Checked, nothing to change')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update checklist with AI' })).toBeInTheDocument()
  })

  it('offers the update again when another PDF came after the one that was checked', () => {
    open({ job: updateJob({ status: 'nothing_changed' }), pdfs: [version(3), version(2), version(1)] })
    expect(screen.getByRole('button', { name: 'Update checklist with AI' })).toBeInTheDocument()
  })

  it.each(['failed', 'stopped'] as const)('says why an update %s, and offers it again', (status) => {
    open({ job: updateJob({ status, reason: 'The Claude credit is used up. Nothing was changed.' }) })
    expect(screen.getByText(/The Claude credit is used up/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update checklist with AI' })).toBeInTheDocument()
  })

  it('offers nothing when there is no other PDF to compare with', () => {
    const { container } = open({ list: { versions: [summary(null)], draft: null, next: '1.1' }, pdfs: [version(1)] })
    expect(container).toBeEmptyDOMElement()
  })

  it('has no button for a head auditor', async () => {
    open({ isAdmin: false, list: NONE })
    open({ isAdmin: false })
    open({ isAdmin: false, job: updateJob({ status: 'review' }) })
    await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument())
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
