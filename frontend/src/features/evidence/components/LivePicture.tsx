import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { LiveDragPoint, LiveKey, LivePicture } from '../types'

/** Keys passed on to the page besides typed text. */
const KEYS: readonly LiveKey[] = ['Enter', 'Backspace', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
/** A press that moves less than this (shown pixels) before it is let go is a click, not a drag. */
const CLICK_SLOP_PX = 4
/** Typed characters are sent together once typing pauses this long, or before a key such as Enter. */
const TYPING_PAUSE_MS = 400

export interface PictureProps {
  picture: LivePicture
  /** False when the picture is only to watch (a run that is not waiting for a person). */
  interactive: boolean
  onClick(x: number, y: number): Promise<void>
  onDrag(path: LiveDragPoint[]): Promise<void>
  onKeys(input: { text: string } | { key: LiveKey }): Promise<void>
}

/** A live page's picture; points are scaled from its shown size to the page's own size. Shared by the run's live view and the sign-in window. */
export default function LivePictureView({ picture, interactive, onClick, onDrag, onKeys }: PictureProps) {
  const press = useRef<{ start: number; shownX: number; shownY: number; path: LiveDragPoint[] } | null>(null)
  const typed = useRef('')
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(typingTimer.current), [])

  const toPage = (el: HTMLElement, clientX: number, clientY: number, t: number): LiveDragPoint => {
    const box = el.getBoundingClientRect()
    const x = box.width > 0 ? ((clientX - box.left) * picture.width) / box.width : 0
    const y = box.height > 0 ? ((clientY - box.top) * picture.height) / box.height : 0
    return { x: Math.min(picture.width, Math.max(0, x)), y: Math.min(picture.height, Math.max(0, y)), t }
  }

  const onPointerDown = (e: PointerEvent<HTMLImageElement>): void => {
    if (!interactive) return
    e.preventDefault()
    // First where it was pressed, then the focus, which must not scroll: a picture partly out of view would move under the pointer.
    const from = toPage(e.currentTarget, e.clientX, e.clientY, 0)
    e.currentTarget.focus({ preventScroll: true })
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // Capture is a nicety: the drag still works inside the picture without it.
    }
    press.current = { start: Date.now(), shownX: e.clientX, shownY: e.clientY, path: [from] }
  }

  const onPointerMove = (e: PointerEvent<HTMLImageElement>): void => {
    const current = press.current
    if (!interactive || current === null) return
    current.path.push(toPage(e.currentTarget, e.clientX, e.clientY, Date.now() - current.start))
  }

  const onPointerUp = (e: PointerEvent<HTMLImageElement>): void => {
    const current = press.current
    press.current = null
    if (!interactive || current === null) return
    const moved = Math.hypot(e.clientX - current.shownX, e.clientY - current.shownY)
    const end = toPage(e.currentTarget, e.clientX, e.clientY, Date.now() - current.start)
    if (moved < CLICK_SLOP_PX && current.path.length === 1) void onClick(end.x, end.y)
    else void onDrag([...current.path, end])
  }

  const flushTyped = (): void => {
    clearTimeout(typingTimer.current)
    if (typed.current === '') return
    const text = typed.current
    typed.current = ''
    void onKeys({ text })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLImageElement>): void => {
    if (!interactive || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key.length === 1) {
      e.preventDefault()
      typed.current += e.key
      clearTimeout(typingTimer.current)
      typingTimer.current = setTimeout(flushTyped, TYPING_PAUSE_MS)
      return
    }
    const key = KEYS.find((k) => k === e.key)
    if (key === undefined) return
    e.preventDefault()
    flushTyped()
    void onKeys({ key })
  }

  return (
    <img
      src={picture.url}
      width={picture.width}
      height={picture.height}
      alt="Live view of the app page"
      draggable={false}
      tabIndex={interactive ? 0 : -1}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        press.current = null
      }}
      onKeyDown={onKeyDown}
      className={`block h-auto w-full select-none rounded border border-slate-200 ${
        interactive ? 'cursor-crosshair touch-none focus:outline-none focus:ring-2 focus:ring-blue-500' : ''
      }`}
    />
  )
}
