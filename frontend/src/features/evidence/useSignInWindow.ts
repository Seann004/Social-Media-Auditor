import { useCallback, useEffect, useRef, useState } from 'react'
import {
  EvidenceApiError,
  getSignInPicture,
  openSignInWindow,
  sendSignInClick,
  sendSignInDrag,
  sendSignInKeys,
  sentenceOf,
  signInCancel,
  signInDone,
} from './api'
import type { LiveDragPoint, LiveKey, LivePicture } from './types'

/** How often the window asks for a new picture of the sign-in page. */
const PICTURE_EVERY_MS = 700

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
  /** An input or Done is on its way. */
  busy: boolean
  /** Done is looking whether the account is signed in. */
  checking: boolean
  /** The last Done couldn't tell, so a person may say that the account is signed in. */
  canKeep: boolean
  error: string | null
  start(accountId: string): Promise<void>
  /**
   * Keeps the sign-in for later runs and closes the window, once the account is seen signed in; true then. Otherwise the
   * window stays, and `error` says why. `keep`: also keeps a sign-in that SafetyAudit can't tell about.
   */
  done(keep?: boolean): Promise<boolean>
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
  const [checking, setChecking] = useState(false)
  const [canKeep, setCanKeep] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const openId = useRef<string | null>(null)
  /** The window whose sign-in Done is checking: the server closes that one itself. */
  const checkedId = useRef<string | null>(null)
  /** Counts opens and closes, so that a late answer never touches another window, and one that opens too late is cancelled. */
  const turn = useRef(0)

  useEffect(() => {
    openId.current = windowId
  }, [windowId])

  // Leaving the page with a window open cancels it, so that no browser stays open for nothing and the next window can open.
  // Not while Done checks it: a sign-in that works is still kept then. A reloaded or closed tab never unmounts: `pagehide`.
  useEffect(() => {
    const cancelOpen = (): void => {
      if (openId.current !== null && openId.current !== checkedId.current) cancelQuietly(projectId, openId.current)
    }
    window.addEventListener('pagehide', cancelOpen)
    return () => {
      window.removeEventListener('pagehide', cancelOpen)
      turn.current += 1
      cancelOpen()
    }
  }, [projectId])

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
        // While Done checks the window, only its answer says whether the window closed because the sign-in was kept.
        if (isGone(err) && checkedId.current !== windowId) {
          // Closed on the server (left idle): say so and stop asking.
          setError(sentenceOf(err))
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
    const mine = turn.current
    const whileOpen = (update: () => void): void => {
      if (turn.current === mine) update()
    }
    setInFlight((n) => n + 1)
    setError(null)
    setCanKeep(false)
    const sent = queue.current
      .then(work)
      .catch((err: unknown) => whileOpen(() => setError(sentenceOf(err))))
      .finally(() => whileOpen(() => setInFlight((n) => n - 1)))
    queue.current = sent
    return sent
  }, [])

  /** Turns to the next account's window, or to none. What the last window still answers is for nobody, and holds up nothing. */
  const turnTo = useCallback((next: string | null): void => {
    turn.current += 1
    queue.current = Promise.resolve()
    openId.current = null
    checkedId.current = null
    setAccountId(next)
    setWindowId(null)
    setInFlight(0)
    setChecking(false)
    setCanKeep(false)
    setError(null)
  }, [])

  const start = useCallback(
    async (next: string): Promise<void> => {
      turnTo(next)
      const mine = turn.current
      try {
        const { windowId: opened } = await openSignInWindow(projectId, next)
        if (turn.current !== mine) {
          cancelQuietly(projectId, opened)
          return
        }
        setWindowId(opened)
      } catch (err) {
        if (turn.current === mine) setError(sentenceOf(err))
      }
    },
    [projectId, turnTo],
  )

  const done = useCallback(
    async (keep = false): Promise<boolean> => {
      if (windowId === null) return false
      const mine = turn.current
      let connected = false
      checkedId.current = windowId
      setChecking(true)
      await send(async () => {
        const answer = await signInDone(projectId, windowId, keep)
        connected = answer.connected
        if (connected || turn.current !== mine) return
        setError(answer.note)
        setCanKeep(answer.canKeep)
      })
      if (turn.current === mine) {
        checkedId.current = null
        setChecking(false)
        if (connected) turnTo(null)
      } else if (!connected) {
        // The page was left meanwhile: nobody goes on with this window.
        cancelQuietly(projectId, windowId)
      }
      return connected
    },
    [projectId, windowId, send, turnTo],
  )

  const close = useCallback((): void => {
    if (windowId !== null) cancelQuietly(projectId, windowId)
    turnTo(null)
  }, [projectId, windowId, turnTo])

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

  return { accountId, windowId, picture, busy: inFlight > 0, checking, canKeep, error, start, done, close, click, keys, drag }
}
