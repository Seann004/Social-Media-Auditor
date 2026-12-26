import { useCallback, useEffect, useRef, useState } from 'react'
import {
  EvidenceApiError,
  getSignInPicture,
  openSignInWindow,
  sendSignInClick,
  sendSignInDrag,
  sendSignInKeys,
  signInCancel,
  signInDone,
} from './api'
import type { LiveDragPoint, LiveKey, LivePicture } from './types'

/** How often the window asks for a new picture of the sign-in page. */
const PICTURE_EVERY_MS = 700
const FAILED = 'Something went wrong. Try again.'

const sentence = (err: unknown): string => (err instanceof EvidenceApiError ? err.message : FAILED)
const isGone = (err: unknown): boolean => err instanceof EvidenceApiError && err.status === 404
/** Closes a window without waiting; the server also closes a window left idle, so a failure here is harmless. */
const cancelQuietly = (projectId: string, windowId: string): void => {
  void Promise.resolve()
    .then(() => signInCancel(projectId, windowId))
    .catch(() => undefined)
}

export interface UseSignInWindowResult {
  /** The account whose window is shown, or null when none is. */
  accountId: string | null
  /** Null while it opens, and after a refusal. */
  windowId: string | null
  picture: LivePicture | null
  /** An input, Done or Cancel is on its way. */
  busy: boolean
  error: string | null
  start(accountId: string): Promise<void>
  /** Saves the sign-in for later runs; true once saved and closed. */
  done(): Promise<boolean>
  /** Closes the window and saves nothing. */
  close(): void
  click(x: number, y: number): Promise<void>
  keys(input: { text: string } | { key: LiveKey }): Promise<void>
  drag(path: LiveDragPoint[]): Promise<void>
}

/**
 * One sign-in window at a time on a project: SafetyAudit's own browser on the app's sign-in page, shown as a live
 * picture the auditor clicks and types in. Inputs are sent one after another. A window left open when the page is
 * closed is cancelled; the server also closes it after a while.
 */
export function useSignInWindow(projectId: string): UseSignInWindowResult {
  const [accountId, setAccountId] = useState<string | null>(null)
  const [windowId, setWindowId] = useState<string | null>(null)
  const [picture, setPicture] = useState<LivePicture | null>(null)
  const [inFlight, setInFlight] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const openId = useRef<string | null>(null)
  /** Counts opens and closes, so a window that opens after it was already closed is cancelled at once. */
  const turn = useRef(0)

  useEffect(() => {
    openId.current = windowId
  }, [windowId])

  // Leaving the page with a window open cancels it, so no browser stays open for nothing.
  useEffect(
    () => () => {
      if (openId.current !== null) cancelQuietly(projectId, openId.current)
    },
    [projectId],
  )

  useEffect(() => {
    if (windowId === null) return undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let shown: string | null = null
    const poll = async (): Promise<void> => {
      try {
        const next = await getSignInPicture(projectId, windowId)
        if (stopped) {
          if (next) URL.revokeObjectURL(next.url)
          return
        }
        if (next !== null) {
          if (shown !== null) URL.revokeObjectURL(shown)
          shown = next.url
          setPicture(next)
        }
      } catch (err) {
        if (stopped) return
        if (isGone(err)) {
          // Closed on the server (left idle): say so and stop asking.
          setError(sentence(err))
          setWindowId(null)
          return
        }
      }
      timer = setTimeout(() => void poll(), PICTURE_EVERY_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
      if (shown !== null) URL.revokeObjectURL(shown)
      setPicture(null)
    }
  }, [projectId, windowId])

  const send = useCallback((work: () => Promise<void>): Promise<void> => {
    setInFlight((n) => n + 1)
    setError(null)
    const turn = queue.current.then(work).catch((err: unknown) => setError(sentence(err))).finally(() => setInFlight((n) => n - 1))
    queue.current = turn
    return turn
  }, [])

  const start = useCallback(
    async (next: string): Promise<void> => {
      turn.current += 1
      const mine = turn.current
      setAccountId(next)
      setWindowId(null)
      setError(null)
      try {
        const { windowId: opened } = await openSignInWindow(projectId, next)
        if (turn.current !== mine) {
          cancelQuietly(projectId, opened)
          return
        }
        setWindowId(opened)
      } catch (err) {
        if (turn.current === mine) setError(sentence(err))
      }
    },
    [projectId],
  )

  const reset = (): void => {
    turn.current += 1
    openId.current = null
    setAccountId(null)
    setWindowId(null)
    setError(null)
  }

  const done = useCallback(async (): Promise<boolean> => {
    if (windowId === null) return false
    let saved = false
    await send(async () => {
      await signInDone(projectId, windowId)
      saved = true
    })
    if (saved) reset()
    return saved
  }, [projectId, windowId, send])

  const close = useCallback((): void => {
    if (windowId !== null) cancelQuietly(projectId, windowId)
    reset()
  }, [projectId, windowId])

  const click = useCallback(
    (x: number, y: number) => (windowId === null ? Promise.resolve() : send(() => sendSignInClick(projectId, windowId, Math.round(x), Math.round(y)))),
    [projectId, windowId, send],
  )
  const keys = useCallback(
    (input: { text: string } | { key: LiveKey }) => (windowId === null ? Promise.resolve() : send(() => sendSignInKeys(projectId, windowId, input))),
    [projectId, windowId, send],
  )
  const drag = useCallback(
    (path: LiveDragPoint[]) =>
      windowId === null ? Promise.resolve() : send(() => sendSignInDrag(projectId, windowId, path.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), t: Math.round(p.t) })))),
    [projectId, windowId, send],
  )

  return { accountId, windowId, picture, busy: inFlight > 0, error, start, done, close, click, keys, drag }
}
