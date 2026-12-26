import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { barColour, markColour, marginBars, sentenceBoxes, wordBoxes, type Mark } from '../marks'
import type { HighlightRect } from '../types'

/** Browsers refuse larger canvases, and memory runs out before that. */
const MAX_CANVAS_PIXELS = 16_000_000
/** While the pane is being resized or zoomed, the page is stretched and drawn sharply once that stops. */
const REDRAW_DELAY_MS = 150

interface PdfPageProps {
  document: PDFDocumentProxy
  /** From 0. */
  index: number
  width: number
  height: number
  marks: readonly Mark[]
  selectedId: number | null
  onSelect?: (changeId: number) => void
}

/** `started` gets the drawing as it begins and says whether to go on with it. */
async function draw(document: PDFDocumentProxy, index: number, width: number, canvas: HTMLCanvasElement, started: (task: RenderTask) => boolean): Promise<void> {
  const page = await document.getPage(index + 1)
  const natural = page.getViewport({ scale: 1 })
  const scale = width / natural.width
  const sharpness = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (width * natural.height * scale)))
  const viewport = page.getViewport({ scale: scale * sharpness })
  // Drawn off screen first, so a redraw never shows an empty page.
  const sheet = window.document.createElement('canvas')
  sheet.width = Math.floor(viewport.width)
  sheet.height = Math.floor(viewport.height)
  const task = page.render({ canvas: sheet, viewport })
  if (!started(task)) task.cancel()
  await task.promise
  canvas.width = sheet.width
  canvas.height = sheet.height
  canvas.getContext('2d')?.drawImage(sheet, 0, 0)
}

/** Gives back what pdf.js keeps of a page, once nothing is being drawn from it any more. */
async function release(document: PDFDocumentProxy, index: number, lastDrawing: Promise<void>): Promise<void> {
  try {
    await lastDrawing
    const page = await document.getPage(index + 1)
    page.cleanup()
  } catch {
    // The document was closed, and its pages with it.
  }
}

function PdfPage({ document, index, width, height, marks, selectedId, onSelect }: PdfPageProps) {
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
  useEffect(() => () => void release(document, index, lastDrawing.current), [document, index])

  return (
    <div className="relative bg-white shadow-sm ring-1 ring-slate-200 overflow-hidden" style={{ width, height }} data-page={index + 1} data-status={status}>
      <canvas ref={canvasRef} className="block w-full h-full" aria-label={`Page ${index + 1}`} role="img" />
      {status === 'drawing' && <p className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">Page {index + 1}</p>}
      {status === 'failed' && <p className="absolute inset-0 flex items-center justify-center text-xs text-rose-600">Page {index + 1} could not be drawn.</p>}
      <MarginBars marks={marks} onSelect={onSelect} />
      {marks.map((mark) => <Highlight key={mark.changeId} mark={mark} isSelected={mark.changeId === selectedId} onSelect={onSelect} />)}
    </div>
  )
}

const percent = (fraction: number): string => `${fraction * 100}%`
const placed = (r: HighlightRect) => ({ left: percent(r.x), top: percent(r.y), width: percent(r.w), height: percent(r.h) })

/**
 * Only the changed words are coloured, so that unchanged text stays plain. The rest of the sentence is outlined
 * while the change is picked, to show where it belongs. The same changes are buttons in the list, so here they are for the mouse only.
 */
function Highlight({ mark, isSelected, onSelect }: { mark: Mark; isSelected: boolean; onSelect?: (changeId: number) => void }) {
  return (
    <div aria-hidden onClick={() => onSelect?.(mark.changeId)} data-change={mark.changeId} data-selected={isSelected || undefined}>
      {isSelected && sentenceBoxes(mark).map((r, i) => (
        <div key={`sentence ${i}`} data-sentence className="absolute rounded-[2px] ring-1 ring-blue-500 bg-blue-200/25 mix-blend-multiply" style={placed(r)} />
      ))}
      {wordBoxes(mark).map((r, i) => (
        <span key={i} className={`absolute cursor-pointer rounded-[2px] mix-blend-multiply ${markColour(mark)} ${isSelected ? 'ring-1 ring-blue-600' : ''}`} style={placed(r)} />
      ))}
    </div>
  )
}

/** A thin bar in the left margin beside every line with a change, to find the changes while scrolling. Wider to click than it looks. */
function MarginBars({ marks, onSelect }: { marks: readonly Mark[]; onSelect?: (changeId: number) => void }) {
  const bars = useMemo(() => marginBars(marks), [marks])
  return (
    <>
      {bars.map((bar, i) => (
        <div key={i} aria-hidden data-bar={bar.changeId} onClick={() => onSelect?.(bar.changeId)}
          className="absolute left-[0.5%] w-[2.5%] min-w-2 flex justify-center cursor-pointer" style={{ top: percent(bar.y), height: percent(bar.h) }}>
          <i className={`block w-[3px] h-full rounded-full ${barColour(bar)}`} />
        </div>
      ))}
    </>
  )
}

export default memo(PdfPage)
