import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { TrackingApiError } from '../../../../../src/features/guidelineTracking/api'
import TrackDialog from '../../../../../src/features/guidelineTracking/components/TrackDialog'
import type { GuidelineSource, Preview } from '../../../../../src/features/guidelineTracking/types'
import { source as savedSource } from '../sample'

const URL = 'https://ico.test/code'
const REFUSED = 'The website refused the automated visit (HTTP 403).'
const SILENT = 'The website did not answer.'
const blocked = (problem: 'refused' | 'unreachable', reason: string): Preview => ({ kind: 'blocked', url: URL, problem, reason })

function open(onOpen: (url: string) => Promise<Preview>, over: { upload?: string | (() => void); source?: GuidelineSource; onTrack?: () => Promise<void> } = {}) {
  const [onClose, onTrack] = [vi.fn(), over.onTrack ?? vi.fn().mockResolvedValue(undefined)]
  render(
    <MemoryRouter>
      <TrackDialog onOpen={onOpen} source={over.source ?? null} upload={over.upload ?? '/guidelines/G1/versions?upload=1'} onTrack={onTrack} onClose={onClose} />
    </MemoryRouter>,
  )
  return { user: userEvent.setup(), dialog: within(screen.getByRole('dialog')), onClose, onTrack }
}

const type = async (user: ReturnType<typeof userEvent.setup>, dialog: ReturnType<typeof within>) => {
  const field = dialog.getByLabelText('Web address')
  await user.clear(field)
  await user.type(field, `${URL}{Enter}`)
}

const SKIP = 'Skip, and upload the PDF'

describe('skipping the website', () => {
  it('leads to the upload before any address is tried', async () => {
    const onOpen = vi.fn()
    const { user, dialog, onClose } = open(onOpen)
    const skip = dialog.getByRole('link', { name: SKIP })
    expect(skip).toHaveAttribute('href', '/guidelines/G1/versions?upload=1')
    await user.click(skip)
    expect(onClose).toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('opens the upload of a guideline that does not exist yet', async () => {
    const upload = vi.fn()
    const { user, dialog, onClose } = open(vi.fn(), { upload })
    await user.click(dialog.getByRole('button', { name: SKIP }))
    expect(upload).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('is not offered when the website of a tracked guideline is changed', () => {
    const { dialog } = open(vi.fn(), { source: savedSource() })
    expect(dialog.queryByRole('link', { name: SKIP })).not.toBeInTheDocument()
  })

  it('is offered once: not next to a refused website, or once an address is open', async () => {
    const { user, dialog } = open(vi.fn().mockResolvedValueOnce(blocked('refused', REFUSED)).mockResolvedValueOnce({ kind: 'pdf', url: URL, pageCount: 3 }))
    await type(user, dialog)
    await dialog.findByRole('alert')
    expect(dialog.queryByRole('link', { name: SKIP })).not.toBeInTheDocument()
    await type(user, dialog)
    await dialog.findByRole('button', { name: 'Start tracking' })
    expect(dialog.queryByRole('link', { name: SKIP })).not.toBeInTheDocument()
  })
})

describe('a website whose first check does not work', () => {
  it('is not added when it refuses, and offers the upload instead', async () => {
    const { user, dialog, onClose, onTrack } = open(vi.fn().mockResolvedValue(blocked('refused', REFUSED)))
    await type(user, dialog)
    const box = await dialog.findByRole('alert')
    expect(box).toHaveTextContent('It was not added')
    expect(box).toHaveTextContent(REFUSED)
    expect(dialog.queryByRole('button', { name: /Track with reminders|Start tracking/ })).not.toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    const upload = dialog.getByRole('link', { name: 'Upload the PDF instead' })
    expect(upload).toHaveAttribute('href', '/guidelines/G1/versions?upload=1')
    await user.click(upload)
    expect(onClose).toHaveBeenCalled()
    expect(onTrack).not.toHaveBeenCalled()
  })

  it('can be tried again when it did not answer', async () => {
    const onOpen = vi.fn().mockResolvedValueOnce(blocked('unreachable', SILENT)).mockResolvedValueOnce({ kind: 'pdf', url: URL, pageCount: 3 })
    const { user, dialog } = open(onOpen)
    await type(user, dialog)
    const box = await dialog.findByRole('alert')
    expect(box).toHaveTextContent(SILENT)
    expect(box).toHaveTextContent(/try again later/i)
    await user.click(dialog.getByRole('button', { name: 'Try again' }))
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(await dialog.findByRole('button', { name: 'Start tracking' })).toBeInTheDocument()
    expect(dialog.queryByText('It was not added')).not.toBeInTheDocument()
  })

  it('opens the upload of a guideline that does not exist yet, and no longer names the Generator', async () => {
    const upload = vi.fn()
    const { user, dialog, onClose } = open(vi.fn().mockResolvedValue(blocked('refused', REFUSED)), { upload })
    await type(user, dialog)
    await user.click(await dialog.findByRole('button', { name: 'Upload the PDF instead' }))
    expect(upload).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
    expect(dialog.queryByText(/Generator/)).not.toBeInTheDocument()
  })

  it('says the same when only the saving finds out', async () => {
    const onTrack = vi.fn().mockRejectedValue(new TrackingApiError(422, REFUSED, { problem: 'refused' }))
    const { user, dialog, onClose } = open(vi.fn().mockResolvedValue({ kind: 'pdf', url: URL, pageCount: 3 }), { onTrack })
    await type(user, dialog)
    await user.click(await dialog.findByRole('button', { name: 'Start tracking' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('It was not added')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says that the website tracked until now stays', async () => {
    const { user, dialog } = open(vi.fn().mockResolvedValue(blocked('refused', REFUSED)), { source: savedSource() })
    await type(user, dialog)
    const box = await dialog.findByRole('alert')
    expect(box).toHaveTextContent('It was not changed')
    expect(box).toHaveTextContent('The website that is tracked now stays.')
  })

  it('goes away when another address is typed', async () => {
    const { user, dialog } = open(vi.fn().mockResolvedValue(blocked('refused', REFUSED)))
    await type(user, dialog)
    await dialog.findByRole('alert')
    await user.type(dialog.getByLabelText('Web address'), '/2')
    await waitFor(() => expect(dialog.queryByRole('alert')).not.toBeInTheDocument())
  })
})
