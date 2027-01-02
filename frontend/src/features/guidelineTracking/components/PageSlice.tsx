import { memo, useEffect, useRef, useState } from 'react'
import type { Mark } from '../marks'
import type { PageImages } from '../pageImages'
import PageMarks from './PageMarks'

/** While the view is being resized or zoomed, the strip is stretched and drawn sharply once that stops. */
const REDRAW_DELAY_MS = 150

export interface PageSliceProps {
  /** The shared drawings of the document's pages. */
  images: PageImages
  /** From 0. */
  index: number
  /** The part of the page shown, as fractions of its height. */
  from: number
  to: number
  width: number
  /** The whole page's height on screen. */
  pageHeight: number
  /** All the marks of the page: those outside the strip are cut off. */
  marks: readonly Mark[]
  activeId: number | null
  activePart?: number | null
  onSelect?: (changeId: number, part?: number) => void
  onHover?: (changeId: number | null, part?: number) => void
}

/** One strip of a page in the lined-up view: its part copied from the page's shared drawing, with the page's marks over it. */
function PageSlice({ images, index, from, to, width, pageHeight, marks, activeId, activePart, onSelect, onHover }: PageSliceProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const isDrawn = useRef(false)
  const [status, setStatus] = useState<'drawing' | 'drawn' | 'failed'>('drawing')

  useEffect(() => {
    // Without width, as in a hidden view, there is nothing to draw, and a blank drawing would push real ones out of the store.
    if (width <= 0) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      images.get(index, width).then(
        (sheet) => {
          const canvas = canvasRef.current
          if (cancelled || !canvas) return
          const top = Math.round(from * sheet.height)
          const height = Math.max(1, Math.round((to - from) * sheet.height))
          canvas.width = sheet.width
          canvas.height = height
          canvas.getContext('2d')?.drawImage(sheet, 0, top, sheet.width, height, 0, 0, sheet.width, height)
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
    }
  }, [images, index, width, from, to])

  return (
    <div className="relative overflow-hidden bg-white" style={{ width, height: (to - from) * pageHeight }} data-slice={index + 1} data-status={status}>
      <canvas ref={canvasRef} className="block w-full h-full" aria-hidden />
      {status === 'failed' && <p className="absolute inset-0 flex items-center justify-center text-xs text-rose-600">Page {index + 1} could not be drawn.</p>}
      <div data-whole-page className="absolute left-0" style={{ top: -from * pageHeight, width, height: pageHeight }}>
        <PageMarks marks={marks} activeId={activeId} activePart={activePart} onSelect={onSelect} onHover={onHover} />
      </div>
    </div>
  )
}

export default memo(PageSlice)
