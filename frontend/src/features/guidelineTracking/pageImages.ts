import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'

/** Browsers refuse larger canvases, and memory runs out before that. */
const MAX_CANVAS_PIXELS = 16_000_000

/**
 * Draws a page (from 0) at a width in CSS pixels onto a new canvas, as sharp as the screen allows.
 * `started` gets the drawing as it begins and says whether to go on with it.
 */
export async function drawPage(
  document: PDFDocumentProxy,
  index: number,
  width: number,
  started: (task: RenderTask) => boolean = () => true,
): Promise<HTMLCanvasElement> {
  const page = await document.getPage(index + 1)
  const natural = page.getViewport({ scale: 1 })
  const scale = width / natural.width
  const sharpness = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (width * natural.height * scale)))
  const viewport = page.getViewport({ scale: scale * sharpness })
  const sheet = window.document.createElement('canvas')
  sheet.width = Math.floor(viewport.width)
  sheet.height = Math.floor(viewport.height)
  const task = page.render({ canvas: sheet, viewport })
  if (!started(task)) task.cancel()
  await task.promise
  return sheet
}

/** Gives back what pdf.js keeps of a page, once `after` is done. Drawings made from it stay. */
export async function releasePage(document: PDFDocumentProxy, index: number, after: Promise<unknown> = Promise.resolve()): Promise<void> {
  try {
    await after
    const page = await document.getPage(index + 1)
    page.cleanup()
  } catch {
    // The document was closed, and its pages with it.
  }
}

export interface PageImages {
  /** A page (from 0) drawn at a width: drawn once and shared by everyone who asks. */
  get(index: number, width: number): Promise<HTMLCanvasElement>
}

/** Keeps the last few drawings of a document's pages, so that the strips cut from one page draw it only once. */
export function createPageImages(document: PDFDocumentProxy, keep = 6): PageImages {
  // A Map keeps the order its entries were put in, so the first is the one used longest ago.
  const drawings = new Map<string, Promise<HTMLCanvasElement>>()
  const remember = (key: string, drawing: Promise<HTMLCanvasElement>) => {
    drawings.delete(key)
    drawings.set(key, drawing)
    for (const oldest of drawings.keys()) {
      if (drawings.size <= keep) break
      drawings.delete(oldest)
    }
  }
  return {
    get(index, width) {
      const key = `${index} ${width}`
      const known = drawings.get(key)
      if (known) {
        remember(key, known)
        return known
      }
      const drawing = drawPage(document, index, width).finally(() => releasePage(document, index))
      remember(key, drawing)
      drawing.catch(() => {
        if (drawings.get(key) === drawing) drawings.delete(key)
      })
      return drawing
    },
  }
}
