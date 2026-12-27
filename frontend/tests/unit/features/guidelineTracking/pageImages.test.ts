import type { PDFDocumentProxy } from 'pdfjs-dist'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPageImages } from '../../../../src/features/guidelineTracking/pageImages'

// Drawing itself needs a real browser: the end-to-end test does that. This is about when a page is drawn again.
let drawn: string[]
let cleaned: number[]
let failNext: boolean

function documentOfPages(): PDFDocumentProxy {
  const pageOf = (number: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: ({ viewport }: { viewport: { width: number } }) => {
      const fails = failNext
      failNext = false
      return {
        promise: fails ? Promise.reject(new Error('broken page')) : Promise.resolve().then(() => void drawn.push(`${number} at ${viewport.width}`)),
        cancel: () => {},
      }
    },
    cleanup: () => void cleaned.push(number),
  })
  return { getPage: async (number: number) => pageOf(number) } as unknown as PDFDocumentProxy
}

beforeEach(() => {
  drawn = []
  cleaned = []
  failNext = false
})

describe('createPageImages', () => {
  it('draws a page once for a width and shares it with everyone who asks', async () => {
    const images = createPageImages(documentOfPages())
    const [first, second] = await Promise.all([images.get(0, 300), images.get(0, 300)])
    expect(first).toBe(second)
    expect(await images.get(0, 300)).toBe(first)
    expect(drawn).toEqual(['1 at 300'])
    expect(first.width).toBe(300)
    expect(first.height).toBe(400)
  })

  it('draws the page again for a different width', async () => {
    const images = createPageImages(documentOfPages())
    await images.get(0, 300)
    await images.get(0, 450)
    expect(drawn).toEqual(['1 at 300', '1 at 450'])
  })

  it('forgets the drawing used longest ago beyond the number kept, and draws it again when asked', async () => {
    const images = createPageImages(documentOfPages(), 2)
    await images.get(0, 300)
    await images.get(1, 300)
    await images.get(0, 300) // page 1 is now the most recently used
    await images.get(2, 300) // so page 2 goes
    await images.get(0, 300)
    await images.get(1, 300)
    expect(drawn).toEqual(['1 at 300', '2 at 300', '3 at 300', '2 at 300'])
  })

  it('does not keep a drawing that failed, so the next ask tries again', async () => {
    const images = createPageImages(documentOfPages())
    failNext = true
    await expect(images.get(0, 300)).rejects.toThrow('broken page')
    await images.get(0, 300)
    expect(drawn).toEqual(['1 at 300'])
  })

  it('gives back what pdf.js keeps of a page once it is drawn', async () => {
    const images = createPageImages(documentOfPages())
    await images.get(1, 300)
    expect(cleaned).toEqual([2])
  })
})
