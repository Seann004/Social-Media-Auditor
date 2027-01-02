import { fireEvent, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PageSlice from '../../../../../src/features/guidelineTracking/components/PageSlice'
import type { Mark } from '../../../../../src/features/guidelineTracking/marks'
import type { PageImages } from '../../../../../src/features/guidelineTracking/pageImages'

// Drawing itself needs a real browser: the end-to-end test does that. Here the shared drawing is a blank canvas.
const drawImage = vi.fn()

beforeEach(() => {
  drawImage.mockClear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
})

/** Page 2, drawn twice as sharp as its 300 by 400 pixels on screen. */
function drawing(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 600
  canvas.height = 800
  return canvas
}

const word = { page: 2, x: 0.2, y: 0.5, w: 0.2, h: 0.02, strong: true }
const mark: Mark = { changeId: 4, type: 'modified', side: 'after', rects: [word], carets: [] }

/** The middle half of page 2. */
function show(images: PageImages, marks: Mark[] = [], width = 300) {
  const onSelect = vi.fn()
  const view = render(<PageSlice images={images} index={1} from={0.25} to={0.75} width={width} pageHeight={400} marks={marks} activeId={null} onSelect={onSelect} />)
  return { container: view.container, slice: () => view.container.querySelector<HTMLElement>('[data-slice]'), onSelect }
}

describe('PageSlice', () => {
  it('shows only its part of the page, at its height on screen', () => {
    const { slice } = show({ get: () => new Promise(() => {}) })
    expect(slice()?.style.width).toBe('300px')
    expect(slice()?.style.height).toBe('200px')
  })

  it('copies its part from the shared drawing of the page', async () => {
    const images = { get: vi.fn(async () => drawing()) }
    const { slice } = show(images)
    await waitFor(() => expect(slice()).toHaveAttribute('data-status', 'drawn'))
    expect(images.get).toHaveBeenCalledWith(1, 300)
    expect(drawImage).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), 0, 200, 600, 400, 0, 0, 600, 400)
  })

  it('puts the marks of the page where they are on the whole page, and picks a change clicked there', () => {
    const { container, onSelect } = show({ get: () => new Promise(() => {}) }, [mark])
    const page = container.querySelector<HTMLElement>('[data-whole-page]')
    expect(page?.style.top).toBe('-100px')
    expect(page?.style.height).toBe('400px')
    fireEvent.click(container.querySelector('[data-change="4"] span')!)
    expect(onSelect).toHaveBeenCalledWith(4)
  })

  it('draws nothing while it has no width, so that no blank drawing pushes the real ones out of the shared store', async () => {
    const images = { get: vi.fn(async () => drawing()) }
    show(images, [], 0)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(images.get).not.toHaveBeenCalled()
  })

  it('says so when the page could not be drawn', async () => {
    const { container } = show({ get: async () => { throw new Error('broken page') } })
    await waitFor(() => expect(container).toHaveTextContent('Page 2 could not be drawn.'))
  })
})
