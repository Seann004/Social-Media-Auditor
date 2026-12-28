import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

/** A stretch of a scrolling view, in pixels from the top of its content. */
export interface Stretch {
  changeId: number
  /** The page it is on, from 1. */
  page: number
  top: number
  bottom: number
}

export interface OffScreen {
  changeId: number
  page: number
  edge: 'top' | 'bottom'
}

/** The note stays this long after the pointer left the change, so that there is time to reach it. */
const LINGER_MS = 1500

/** Whether what is pointed at lies outside the part of `box` on screen, and on which side. */
export function useOffScreen(box: RefObject<HTMLElement>, stretch: Stretch | null): OffScreen | null {
  const [note, setNote] = useState<OffScreen | null>(null)
  const latest = useRef(stretch)
  latest.current = stretch
  const look = useCallback(() => {
    const [element, wanted] = [box.current, latest.current]
    if (!element || !wanted) return
    const edge = wanted.bottom < element.scrollTop ? 'top' : wanted.top > element.scrollTop + element.clientHeight ? 'bottom' : null
    setNote((shown) => {
      if (!edge) return null
      return shown?.changeId === wanted.changeId && shown.edge === edge && shown.page === wanted.page ? shown : { changeId: wanted.changeId, page: wanted.page, edge }
    })
  }, [box])

  const [changeId, top, bottom] = [stretch?.changeId ?? null, stretch?.top, stretch?.bottom]
  useEffect(() => {
    if (changeId !== null) return look()
    const timer = window.setTimeout(() => setNote(null), LINGER_MS)
    return () => window.clearTimeout(timer)
  }, [changeId, top, bottom, look])
  useEffect(() => {
    const element = box.current
    element?.addEventListener('scroll', look)
    return () => element?.removeEventListener('scroll', look)
  }, [box, look])
  return note
}
