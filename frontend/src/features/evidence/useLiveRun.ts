import { useCallback, useEffect, useRef, useState } from 'react'
import { EvidenceApiError, getLivePicture, getLiveState, sendLiveClick, sendLiveDrag, sendLiveKeys } from './api'
import type { LiveDragPoint, LiveKey, LivePicture, LiveState } from './types'

/** How often the live view asks whether the run waits at a check. */
const STATE_EVERY_MS = 2000
/** How often it asks for a new picture while watching, and while the run waits for a person. */
const PICTURE_EVERY_MS = 1000
const PICTURE_WAITING_EVERY_MS = 500
const SEND_FAILED = 'The input could not be sent. Try again.'

export interface UseLiveRunResult {
  /** Null before the first answer, and once the run has ended. */
  state: LiveState | null
  picture: LivePicture | null
  /** The last picture could not be loaded; it is asked for again. */
  pictureProblem: boolean
  /** An input is on its way to the run's page. */
  sending: boolean
  error: string | null
  click(x: number, y: number): Promise<void>
  keys(input: { text: string } | { key: LiveKey }): Promise<void>
  drag(path: LiveDragPoint[]): Promise<void>
}

const isGone = (err: unknown): boolean => err instanceof EvidenceApiError && err.status === 404

/**
 * Watches a running website check: its state every 2 seconds and a picture of its page every second (every half
 * second while it waits for a person). Inputs are sent one after another, in the order they were made.
 * Stops when `runId` is null (the run ended); until a new run has joined the live view the server answers
 * "not found", and it keeps asking. Every picture's object URL is released.
 */
export function useLiveRun(projectId: string, runId: string | null): UseLiveRunResult {
  const [state, setState] = useState<LiveState | null>(null)
  const [picture, setPicture] = useState<LivePicture | null>(null)
  const [pictureProblem, setPictureProblem] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const waiting = useRef(false)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const inFlight = useRef(0)

  useEffect(() => {
    if (runId === null) return undefined
    let stopped = false
    let stateTimer: ReturnType<typeof setTimeout> | undefined
    let pictureTimer: ReturnType<typeof setTimeout> | undefined
    let shown: string | null = null

    const stop = (): void => {
      stopped = true
      clearTimeout(stateTimer)
      clearTimeout(pictureTimer)
    }

    const pollState = async (): Promise<void> => {
      try {
        const next = await getLiveState(projectId, runId)
        if (stopped) return
        waiting.current = next.waiting !== null
        setState(next)
      } catch (err) {
        if (stopped) return
        // Not (yet) in the live view: a run joins it a few seconds after it starts. Asking stops when the run ends.
        if (isGone(err)) {
          waiting.current = false
          setState(null)
        }
      }
      stateTimer = setTimeout(() => void pollState(), STATE_EVERY_MS)
    }

    const pollPicture = async (): Promise<void> => {
      try {
        const next = await getLivePicture(projectId, runId)
        if (stopped) {
          if (next) URL.revokeObjectURL(next.url)
          return
        }
        if (shown !== null) URL.revokeObjectURL(shown)
        shown = next?.url ?? null
        setPicture(next)
        setPictureProblem(false)
      } catch (err) {
        if (stopped) return
        setPictureProblem(!isGone(err))
      }
      pictureTimer = setTimeout(() => void pollPicture(), waiting.current ? PICTURE_WAITING_EVERY_MS : PICTURE_EVERY_MS)
    }

    void pollState()
    void pollPicture()
    return () => {
      stop()
      waiting.current = false
      if (shown !== null) URL.revokeObjectURL(shown)
      setState(null)
      setPicture(null)
      setPictureProblem(false)
      setError(null)
    }
  }, [projectId, runId])

  const send = useCallback((work: () => Promise<void>): Promise<void> => {
    inFlight.current += 1
    setSending(true)
    setError(null)
    const turn = queue.current
      .then(work)
      .catch((err: unknown) => setError(err instanceof EvidenceApiError ? err.message : SEND_FAILED))
      .finally(() => {
        inFlight.current -= 1
        if (inFlight.current === 0) setSending(false)
      })
    queue.current = turn
    return turn
  }, [])

  const click = useCallback(
    (x: number, y: number) => (runId === null ? Promise.resolve() : send(() => sendLiveClick(projectId, runId, Math.round(x), Math.round(y)))),
    [projectId, runId, send],
  )
  const keys = useCallback(
    (input: { text: string } | { key: LiveKey }) => (runId === null ? Promise.resolve() : send(() => sendLiveKeys(projectId, runId, input))),
    [projectId, runId, send],
  )
  const drag = useCallback(
    (path: LiveDragPoint[]) =>
      runId === null ? Promise.resolve() : send(() => sendLiveDrag(projectId, runId, path.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), t: Math.round(p.t) })))),
    [projectId, runId, send],
  )

  return { state, picture, pictureProblem, sending, error, click, keys, drag }
}
