import { render, waitFor } from '@testing-library/react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PdfPage from '../../../../../src/features/guidelineTracking/components/PdfPage'

// Drawing itself needs a real browser: the end-to-end test does that. This is about what a page leaves behind.
const log: string[] = []
let finish: () => void
let cancel: () => void
let isDrawing: boolean

function documentOfOnePage(): PDFDocumentProxy {
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: () => ({
      promise: new Promise<void>((resolve, reject) => {
        isDrawing = true
        finish = () => { log.push('drawn'); cancel = () => {}; resolve() }
        cancel = () => { log.push('stopped'); reject(new Error('cancelled')) }
      }),
      cancel: () => cancel(),
    }),
    cleanup: () => log.push('cleaned'),
  }
  return { getPage: async () => page } as unknown as PDFDocumentProxy
}

const show = () => {
  const view = render(<PdfPage document={documentOfOnePage()} index={0} width={300} height={400} marks={[]} selectedId={null} />)
  return { ...view, page: () => view.container.querySelector('[data-page]') }
}

beforeEach(() => {
  log.length = 0
  isDrawing = false
  finish = () => { throw new Error('not drawing yet') }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

describe('PdfPage', () => {
  it('gives back the memory of a drawn page when it leaves the screen', async () => {
    const { page, unmount } = show()
    await waitFor(() => finish())
    await waitFor(() => expect(page()).toHaveAttribute('data-status', 'drawn'))
    expect(log).toEqual(['drawn'])
    unmount()
    await waitFor(() => expect(log).toEqual(['drawn', 'cleaned']))
  })

  it('stops a drawing that is no longer needed first, and then gives back its memory', async () => {
    const { unmount } = show()
    await waitFor(() => expect(isDrawing).toBe(true))
    unmount()
    await waitFor(() => expect(log).toEqual(['stopped', 'cleaned']))
  })
})
