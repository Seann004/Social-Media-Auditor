import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  compareVersions: vi.fn(),
  startChecklistUpdate: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import ChecklistUpdateDialog from '../../../../../src/features/guidelineTracking/components/ChecklistUpdateDialog'
import { comparison, updateJob, version } from '../sample'

const api = vi.mocked(trackingApi)
const pdfs = [version(3, { label: 'Edition 3' }), version(2), version(1)]

function open(over: Partial<Parameters<typeof ChecklistUpdateDialog>[0]> = {}) {
  const props = { guidelineId: 'G1', kind: 'update' as const, pdfs, madeFromId: 'v1' as string | null, onStarted: vi.fn(), onClose: vi.fn(), ...over }
  render(<ChecklistUpdateDialog {...props} />)
  return { ...props, user: userEvent.setup(), dialog: within(screen.getByRole('dialog')) }
}

beforeEach(() => {
  vi.resetAllMocks()
  api.compareVersions.mockResolvedValue(comparison())
  api.startChecklistUpdate.mockResolvedValue({ update: updateJob() })
})

describe('ChecklistUpdateDialog', () => {
  it('shows both PDFs, the time and the price, and starts', async () => {
    const { user, dialog, onStarted, onClose } = open()
    expect(screen.getByRole('dialog', { name: 'Update checklist with AI' })).toBeInTheDocument()
    expect(dialog.getByLabelText('The checklist was made from')).toHaveDisplayValue('Version 1')
    expect(dialog.getByText('Version 3 · Edition 3')).toBeInTheDocument()
    expect(dialog.getByText(/about 4 to 12 minutes/)).toBeInTheDocument()
    expect(dialog.getByText(/about \$0\.60 to \$2\.50/)).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Start update' }))
    expect(api.startChecklistUpdate).toHaveBeenCalledWith('G1', { kind: 'update', fromVersionId: 'v1', toVersionId: 'v3' })
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(updateJob()))
    expect(onClose).toHaveBeenCalled()
  })

  it('starts from another PDF when that is corrected', async () => {
    const { user, dialog } = open()
    const picker = dialog.getByLabelText('The checklist was made from')
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Version 2', 'Version 1'])
    await user.selectOptions(picker, 'Version 2')
    await waitFor(() => expect(api.compareVersions).toHaveBeenLastCalledWith('G1', 'v2', 'v3', expect.anything()))
    await user.click(dialog.getByRole('button', { name: 'Start update' }))
    expect(api.startChecklistUpdate).toHaveBeenCalledWith('G1', { kind: 'update', fromVersionId: 'v2', toVersionId: 'v3' })
  })

  it('asks for the PDF when it is not known', async () => {
    const { user, dialog } = open({ madeFromId: null })
    expect(dialog.getByRole('button', { name: 'Start update' })).toBeDisabled()
    expect(api.compareVersions).not.toHaveBeenCalled()
    await user.selectOptions(dialog.getByLabelText('The checklist was made from'), 'Version 1')
    expect(dialog.getByRole('button', { name: 'Start update' })).toBeEnabled()
  })

  it('warns before paying when the two PDFs are hardly alike', async () => {
    api.compareVersions.mockResolvedValue(comparison({ inPlace: 0.049 }))
    const { dialog } = open()
    expect(await dialog.findByRole('alert')).toHaveTextContent('Only 5% of version 1 still stands in the same place in version 3')
    expect(dialog.getByRole('button', { name: 'Start update' })).toBeEnabled()
  })

  it('gives no warning at half or more, or when the comparison does not load', async () => {
    api.compareVersions.mockResolvedValueOnce(comparison({ inPlace: 0.5 })).mockRejectedValueOnce(new Error('away'))
    const { user, dialog } = open()
    await waitFor(() => expect(api.compareVersions).toHaveBeenCalled())
    await user.selectOptions(dialog.getByLabelText('The checklist was made from'), 'Version 2')
    await waitFor(() => expect(api.compareVersions).toHaveBeenCalledTimes(2))
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('stays open and says why it cannot start', async () => {
    api.startChecklistUpdate.mockRejectedValue(new trackingApi.TrackingApiError(409, 'Save or discard your changes first.'))
    const { user, dialog, onClose } = open()
    await user.click(dialog.getByRole('button', { name: 'Start update' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('Save or discard your changes first.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('creates a checklist from the newest PDF, with nothing to compare', async () => {
    const { user, dialog } = open({ kind: 'create', madeFromId: null })
    expect(screen.getByRole('dialog', { name: 'Create checklist' })).toBeInTheDocument()
    expect(dialog.queryByLabelText('The checklist was made from')).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Create checklist' }))
    expect(api.startChecklistUpdate).toHaveBeenCalledWith('G1', { kind: 'create', toVersionId: 'v3' })
    expect(api.compareVersions).not.toHaveBeenCalled()
  })
})
