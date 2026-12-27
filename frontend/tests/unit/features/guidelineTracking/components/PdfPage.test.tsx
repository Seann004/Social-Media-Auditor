import { fireEvent, render, waitFor } from '@testing-library/react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PdfPage from '../../../../../src/features/guidelineTracking/components/PdfPage'
import type { Mark } from '../../../../../src/features/guidelineTracking/marks'
import type { HighlightRect } from '../../../../../src/features/guidelineTracking/types'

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
  const view = render(<PdfPage document={documentOfOnePage()} index={0} width={300} height={400} marks={[]} activeId={null} />)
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

describe('marks on a page', () => {
  const word: HighlightRect = { page: 1, x: 0.2, y: 0.3, w: 0.2, h: 0.02, strong: true }
  const rest: HighlightRect = { ...word, x: 0.45, w: 0.3, strong: false }
  const mark = (rects: HighlightRect[]): Mark => ({ changeId: 5, type: 'modified', side: 'after', rects, carets: [] })
  const showMarks = (marks: Mark[], activeId: number | null = null) => {
    const onSelect = vi.fn()
    const { container } = render(<PdfPage document={documentOfOnePage()} index={0} width={300} height={400} marks={marks} activeId={activeId} onSelect={onSelect} />)
    return { container, onSelect }
  }

  it('colours only the changed words of a change that is not picked', () => {
    const { container } = showMarks([mark([word, rest])])
    expect(container.querySelectorAll('[data-change="5"] span')).toHaveLength(1)
    expect(container.querySelector('[data-sentence]')?.className).not.toContain('ring')
  })

  it('outlines the whole sentence of the picked change', () => {
    const { container } = showMarks([mark([word, rest])], 5)
    expect(container.querySelectorAll('[data-change="5"] span')).toHaveLength(1)
    expect(container.querySelectorAll('[data-change="5"] [data-sentence]')).toHaveLength(1)
    expect(container.querySelector('[data-sentence]')?.className).toContain('ring')
  })

  it('shows a change without changed words only once it is picked', () => {
    expect(showMarks([mark([rest])]).container.querySelector('[data-change="5"] span, [data-sentence].ring-1')).toBeNull()
    expect(showMarks([mark([rest])], 5).container.querySelector('[data-sentence].ring-1')).not.toBeNull()
  })

  it('puts a bar in the margin beside each changed line, which picks the change', () => {
    const { container, onSelect } = showMarks([mark([word, { ...word, y: 0.4 }])])
    const bars = container.querySelectorAll('[data-bar="5"]')
    expect(bars).toHaveLength(2)
    fireEvent.click(bars[1])
    expect(onSelect).toHaveBeenCalledWith(5)
  })
})
