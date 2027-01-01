import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import TrackDialog from '../../../../../src/features/guidelineTracking/components/TrackDialog'
import type { DocumentLink, GuidelineSource, Preview } from '../../../../../src/features/guidelineTracking/types'
import { source as savedSource } from '../sample'

const own = (n: number): DocumentLink => ({ url: `https://r.test/own-${n}.pdf`, label: `Own PDF ${n}` })
const linked = (n: number): DocumentLink => ({
  url: `https://r.test/linked-${n}.pdf`, label: `Linked PDF ${n}`, foundOn: { url: `https://r.test/page-${n}`, title: `Page ${n}` },
})

const page = (documents: DocumentLink[], suggestedUrl: string | null): Preview =>
  ({ kind: 'page', url: 'https://r.test/guideline', title: 'Guideline', documents, suggestedUrl, unopened: 0 })

async function openWith(preview: Preview, source: GuidelineSource | null = null) {
  const onTrack = vi.fn().mockResolvedValue(undefined)
  const user = userEvent.setup()
  render(<TrackDialog onOpen={vi.fn().mockResolvedValue(preview)} source={source} uploadTo={null} onTrack={onTrack} onClose={vi.fn()} />)
  const dialog = screen.getByRole('dialog')
  const field = within(dialog).getByLabelText('Web address')
  await user.clear(field)
  await user.type(field, 'https://r.test/guideline{Enter}')
  await within(dialog).findByRole('radio', { name: /text of this page/i })
  return { user, dialog, onTrack }
}

const shownPdfs = (dialog: HTMLElement) =>
  within(dialog).getAllByRole('radio').map((r) => r.closest('label')?.textContent ?? '').filter((t) => /(Own|Linked) PDF \d/.test(t))

describe('folding away the extra PDFs from linked pages', () => {
  it('shows the typed page PDFs, the suggestion and the page text, and folds the rest behind one button', async () => {
    const docs = [own(1), own(2), ...[1, 2, 3, 4, 5, 6].map(linked)]
    const { dialog } = await openWith(page(docs, linked(4).url))
    expect(shownPdfs(dialog)).toHaveLength(3)
    expect(within(dialog).getByRole('radio', { name: /Own PDF 1/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: /Own PDF 2/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: /Linked PDF 4/ })).toBeChecked()
    expect(within(dialog).getByText('on Page 4')).toBeInTheDocument()
    expect(within(dialog).queryByRole('radio', { name: /Linked PDF 1/ })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Show 5 more from linked pages' })).toBeInTheDocument()
  })

  it('shows every PDF in order once the button is pressed, and keeps the choice', async () => {
    const docs = [own(1), own(2), ...[1, 2, 3, 4, 5, 6].map(linked)]
    const { user, dialog } = await openWith(page(docs, linked(4).url))
    await user.click(within(dialog).getByRole('button', { name: /Show 5 more/ }))
    expect(shownPdfs(dialog).map((t) => t.match(/(Own|Linked) PDF \d/)?.[0])).toEqual(docs.map((d) => d.label))
    expect(within(dialog).queryByRole('button', { name: /Show \d+ more/ })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: /Linked PDF 4/ })).toBeChecked()
  })

  it('sends a PDF that was folded away when it is chosen', async () => {
    const docs = [own(1), own(2), ...[1, 2, 3, 4, 5, 6].map(linked)]
    const { user, dialog, onTrack } = await openWith(page(docs, linked(4).url))
    await user.click(within(dialog).getByRole('button', { name: /Show 5 more/ }))
    await user.click(within(dialog).getByRole('radio', { name: /Linked PDF 2/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Start tracking' }))
    expect(onTrack).toHaveBeenCalledWith({ url: 'https://r.test/guideline', mode: 'link', documentUrl: linked(2).url, frequency: 'weekly' })
  })

  it('folds nothing when 3 or fewer would be hidden', async () => {
    const { dialog } = await openWith(page([own(1), ...[1, 2, 3, 4].map(linked)], linked(4).url))
    expect(shownPdfs(dialog)).toHaveLength(5)
    expect(within(dialog).queryByRole('button', { name: /Show \d+ more/ })).not.toBeInTheDocument()
  })

  it('folds nothing when every PDF is on the typed page', async () => {
    const docs = Array.from({ length: 10 }, (_, i) => own(i + 1))
    const { dialog } = await openWith(page(docs, null))
    expect(shownPdfs(dialog)).toHaveLength(10)
    expect(within(dialog).queryByRole('button', { name: /Show \d+ more/ })).not.toBeInTheDocument()
  })

  it('keeps the first PDF chosen and shown when nothing is suggested, and folds the rest', async () => {
    const { dialog } = await openWith(page([1, 2, 3, 4, 5, 6, 7].map(linked), null))
    expect(within(dialog).getByRole('radio', { name: /Linked PDF 1/ })).toBeChecked()
    expect(shownPdfs(dialog)).toHaveLength(1)
    expect(within(dialog).getByRole('button', { name: 'Show 6 more from linked pages' })).toBeInTheDocument()
  })

  it('keeps the saved PDF visible and chosen when tracking is changed', async () => {
    const docs = [own(1), ...[1, 2, 3, 4, 5, 6].map(linked)]
    const saved = savedSource({ url: 'https://r.test/guideline', mode: 'link', documentUrl: linked(5).url })
    const { dialog } = await openWith(page(docs, linked(1).url), saved)
    expect(within(dialog).getByRole('radio', { name: /Linked PDF 5/ })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: /Linked PDF 1/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Show 4 more from linked pages' })).toBeInTheDocument()
  })
})

describe('the text while the tracking is saved', () => {
  it('says that the other PDFs of the page are looked at as well', async () => {
    const { user, dialog, onTrack } = await openWith(page([own(1), own(2)], own(1).url))
    onTrack.mockReturnValue(new Promise(() => {}))
    await user.click(within(dialog).getByRole('button', { name: 'Start tracking' }))
    expect(within(dialog).getByRole('status')).toHaveTextContent('Saving the document and looking at the other PDFs on this page. A large one from a slow website can take a few minutes.')
  })

  it('speaks of one document when the text of the page is tracked', async () => {
    const { user, dialog, onTrack } = await openWith(page([own(1), own(2)], own(1).url))
    onTrack.mockReturnValue(new Promise(() => {}))
    await user.click(within(dialog).getByRole('radio', { name: /text of this page/i }))
    await user.click(within(dialog).getByRole('button', { name: 'Start tracking' }))
    expect(within(dialog).getByRole('status')).toHaveTextContent('Downloading the document. A large one from a slow website can take a few minutes.')
  })
})
