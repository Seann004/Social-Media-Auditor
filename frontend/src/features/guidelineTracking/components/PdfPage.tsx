import { memo, useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { Mark } from '../marks'
import { drawPage, releasePage } from '../pageImages'
import PageMarks from './PageMarks'

/** While the pane is being resized or zoomed, the page is stretched and drawn sharply once that stops. */
const REDRAW_DELAY_MS = 150

interface PdfPageProps {
  document: PDFDocumentProxy
  /** From 0. */
  index: number
  width: number
  height: number
  marks: readonly Mark[]
  activeId: number | null
  activePart?: number | null
  onSelect?: (changeId: number, part?: number) => void
  onHover?: (changeId: number | null, part?: number) => void
}

/** `started` gets the drawing as it begins and says whether to go on with it. */
async function draw(document: PDFDocumentProxy, index: number, width: number, canvas: HTMLCanvasElement, started: (task: RenderTask) => boolean): Promise<void> {
  // Drawn off screen first, so a redraw never shows an empty page.
  const sheet = await drawPage(document, index, width, started)
  canvas.width = sheet.width
  canvas.height = sheet.height
  canvas.getContext('2d')?.drawImage(sheet, 0, 0)
}

function PdfPage({ document, index, width, height, marks, activeId, activePart, onSelect, onHover }: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const isDrawn = useRef(false)
  const lastDrawing = useRef<Promise<void>>(Promise.resolve())
  const [status, setStatus] = useState<'drawing' | 'drawn' | 'failed'>('drawing')

  useEffect(() => {
    let cancelled = false
    let task: RenderTask | null = null
    const timer = window.setTimeout(() => {
      if (!canvasRef.current) return
      lastDrawing.current = draw(document, index, width, canvasRef.current, (running) => {
        task = running
        return !cancelled
      }).then(
        () => {
          if (cancelled) return
          isDrawn.current = true
          setStatus('drawn')
        },
        () => {
          if (!cancelled) setStatus('failed')
        },
      )
    }, isDrawn.current ? REDRAW_DELAY_MS : 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      task?.cancel()
    }
  }, [document, index, width])

  // After the effect above, so that its drawing is stopped first.
  useEffect(() => () => void releasePage(document, index, lastDrawing.current), [document, index])

  return (
    <div className="relative bg-white shadow-sm ring-1 ring-slate-200 overflow-hidden" style={{ width, height }} data-page={index + 1} data-status={status}>
      <canvas ref={canvasRef} className="block w-full h-full" aria-label={`Page ${index + 1}`} role="img" />
      {status === 'drawing' && <p className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">Page {index + 1}</p>}
      {status === 'failed' && <p className="absolute inset-0 flex items-center justify-center text-xs text-rose-600">Page {index + 1} could not be drawn.</p>}
      <PageMarks marks={marks} activeId={activeId} activePart={activePart} onSelect={onSelect} onHover={onHover} />
    </div>
  )
}

export default memo(PdfPage)
