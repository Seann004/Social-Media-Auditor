import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn().mockResolvedValue([]),
}))
vi.mock('../../../../../src/features/guidelines/exportExcel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelines/exportExcel')>()),
  exportGuidelineToExcel: vi.fn(),
}))

import { exportGuidelineToExcel } from '../../../../../src/features/guidelines/exportExcel'
import GuidelinesPage from '../../../../../src/features/guidelines/pages/GuidelinesPage'
import { useStore } from '../../../../../src/store/useStore'

const exportMock = vi.mocked(exportGuidelineToExcel)
const guideline = (id: string, name: string) => ({ id, name, shortName: id, version: '1.0', description: 'About', source: 'Regulator', categories: ['Age'], itemCount: 1, lastUpdated: '' })
const item = (id: string, guidelineId: string) => ({ id, guidelineId, category: 'Age', text: `Question ${id}?`, severity: 'major' as const })

function open(role: 'admin' | 'head_auditor') {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }],
    guidelines: [guideline('G1', 'Children Code'), guideline('G2', 'Safety Act')],
    checklistItems: [item('a', 'G1'), item('b', 'G2'), item('c', 'G1')],
    loading: false,
  } as never)
  render(
    <MemoryRouter initialEntries={['/guidelines']}>
      <Routes><Route path="/guidelines" element={<GuidelinesPage />} /></Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

beforeEach(() => exportMock.mockReset())

describe('Export to Excel on the Guidelines page', () => {
  it('shows one export button per guideline to a head auditor', () => {
    open('head_auditor')
    expect(screen.getByRole('button', { name: 'Export Children Code to Excel' })).toHaveAttribute('title', 'Export to Excel')
    expect(screen.getByRole('button', { name: 'Export Safety Act to Excel' })).toBeInTheDocument()
  })

  it('exports that guideline with its own items only', async () => {
    const user = open('head_auditor')
    await user.click(screen.getByRole('button', { name: 'Export Children Code to Excel' }))
    expect(exportMock).toHaveBeenCalledTimes(1)
    const [g, items] = exportMock.mock.calls[0]
    expect(g.id).toBe('G1')
    expect(items.map((i) => i.id)).toEqual(['a', 'c'])
  })

  it('shows it to an admin next to delete, and pressing it neither opens the row nor starts a delete', async () => {
    const user = open('admin')
    expect(screen.getByRole('button', { name: 'Delete Children Code' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Export Children Code to Excel' }))
    expect(exportMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Permanently delete/)).toBeNull()
    expect(screen.queryByText('Question a?')).toBeNull()
  })
})

describe('Export to Excel while the file is built', () => {
  const pending = () => {
    let finish: (fail?: boolean) => void = () => {}
    exportMock.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      finish = (fail) => (fail ? reject(new Error('boom')) : resolve())
    }))
    return (fail?: boolean) => finish(fail)
  }
  const button = (name: string) => screen.getByRole('button', { name: `Export ${name} to Excel` })

  it('disables the pressed button with "Exporting…", ignores a second press, and leaves other rows working', async () => {
    const finish = pending()
    const user = open('head_auditor')
    await user.click(button('Children Code'))
    expect(button('Children Code')).toBeDisabled()
    expect(button('Children Code')).toHaveAttribute('title', 'Exporting…')
    await user.click(button('Children Code'))
    expect(exportMock).toHaveBeenCalledTimes(1)
    expect(button('Safety Act')).toBeEnabled()
    await user.click(button('Safety Act'))
    expect(exportMock).toHaveBeenCalledTimes(2)
    finish()
  })

  it('enables the button again when the export finishes', async () => {
    const finish = pending()
    const user = open('head_auditor')
    await user.click(button('Children Code'))
    finish()
    await waitFor(() => expect(button('Children Code')).toBeEnabled())
    expect(button('Children Code')).toHaveAttribute('title', 'Export to Excel')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the error and enables the button when the export fails, and clears it on the next press', async () => {
    const finish = pending()
    const user = open('head_auditor')
    await user.click(button('Children Code'))
    finish(true)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't export this guideline to Excel. Try again.")
    expect(button('Children Code')).toBeEnabled()
    exportMock.mockResolvedValueOnce()
    await user.click(button('Children Code'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
