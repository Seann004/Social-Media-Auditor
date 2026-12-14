import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PageSize } from './pageLayout'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

/** Served by the pdfjsAssets plugin in vite.config.ts: fonts, character maps and image decoders some PDFs need. */
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`

export interface LoadedPdf {
  document: PDFDocumentProxy
  /** Every page's size, so the whole document can be laid out before any page is drawn. */
  sizes: readonly PageSize[]
  close: () => void
}

/** Opens a document for drawing. The bytes are handed to pdf.js's worker and cannot be used again. */
export async function loadPdf(bytes: Uint8Array): Promise<LoadedPdf> {
  const task = pdfjsLib.getDocument({
    data: bytes,
    cMapUrl: `${ASSETS}cmaps/`,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
  })
  const close = () => {
    task.destroy().catch(() => {
      // Closing a document that is already gone.
    })
  }
  try {
    const document = await task.promise
    const numbers = Array.from({ length: document.numPages }, (_, i) => i + 1)
    const sizes = await Promise.all(numbers.map(async (n) => {
      const { width, height } = (await document.getPage(n)).getViewport({ scale: 1 })
      return { width, height }
    }))
    return { document, sizes, close }
  } catch (err) {
    close()
    console.error('A guideline document could not be opened:', err)
    throw new Error('This document could not be opened in the viewer.')
  }
}
