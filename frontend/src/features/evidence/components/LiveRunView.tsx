import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { LiveDragPoint, LiveKey, LivePicture, RunView } from '../types'
import { isRunActive } from '../useItemRun'
import { useLiveRun } from '../useLiveRun'

const NEVER_SOLVES = 'SafetyAudit never solves this itself. Clear it here and the check carries on.'
/** Keys passed on to the page besides typed text. */
const KEYS: readonly LiveKey[] = ['Enter', 'Backspace', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
/** A press that moves less than this (shown pixels) before it is let go is a click, not a drag. */
const CLICK_SLOP_PX = 4
/** Typed characters are sent together once typing pauses this long, or before a key such as Enter. */
const TYPING_PAUSE_MS = 400

const leftWords = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`

interface Props {
  projectId: string
  /** The project's latest run: the live view shows only while an app run is going. */
  run: RunView | null
}

/** The live view of a running app check: watch it, and clear a bot check in the picture while the run waits. */
export default function LiveRunView({ projectId, run }: Props) {
  const runId = run !== null && run.source === 'app' && isRunActive(run) ? run.id : null
  const live = useLiveRun(projectId, runId)
  if (runId === null) return null
  const waiting = live.state?.waiting ?? null

  return (
    <section aria-label="Live view" className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
      {waiting ? (
        <div role="status" className="mb-2 rounded-md border border-blue-200 bg-blue-50 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-blue-900">Waiting for you</p>
            <p className="text-xs tabular-nums text-slate-600">{leftWords(waiting.secondsLeft)}</p>
          </div>
          <p className="mt-1 text-sm text-slate-700">{waiting.reason}</p>
          <p className="mt-1 text-xs text-slate-600">{NEVER_SOLVES}</p>
        </div>
      ) : (
        <p className="mb-2 text-xs font-medium text-slate-600">Live view · watching the check</p>
      )}
      {live.picture ? (
        <LivePictureView picture={live.picture} interactive={waiting !== null} onClick={live.click} onDrag={live.drag} onKeys={live.keys} />
      ) : (
        <p className="text-xs text-slate-500">{live.pictureProblem ? 'The live picture could not be loaded. Trying again…' : 'Waiting for the first picture…'}</p>
      )}
      {live.sending && (
        <p aria-live="polite" className="mt-1 text-xs text-slate-500">
          Sending…
        </p>
      )}
      {live.error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {live.error}
        </p>
      )}
    </section>
  )
}

interface PictureProps {
  picture: LivePicture
  /** Only while the run waits at a check: otherwise the picture is to watch. */
  interactive: boolean
  onClick(x: number, y: number): Promise<void>
  onDrag(path: LiveDragPoint[]): Promise<void>
  onKeys(input: { text: string } | { key: LiveKey }): Promise<void>
}

/** The picture; points are scaled from its shown size to the page's own size. */
function LivePictureView({ picture, interactive, onClick, onDrag, onKeys }: PictureProps) {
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
    e.currentTarget.focus()
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // Capture is a nicety: the drag still works inside the picture without it.
    }
    press.current = { start: Date.now(), shownX: e.clientX, shownY: e.clientY, path: [toPage(e.currentTarget, e.clientX, e.clientY, 0)] }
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
