import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../../store/useStore'
import { EvidenceApiError, getAuditOffer, getNewProjectOffer, sentenceOf, startAudit } from './api'
import type { AppSetupResponse, AuditOffer, RunScope, RunView } from './types'
import { isRunActive } from './useItemRun'

interface Options {
  projectId: string
  /** The latest run of any kind. */
  run: RunView | null
  setup: AppSetupResponse
  /** Called after an audit was started (or refused), to reload the panel. */
  onStarted(): void | Promise<void>
}

export interface UseWholeAuditResult {
  /** Null while it is loading, and on a server that has no such audits yet. */
  offer: AuditOffer | null
  /** Why the offer couldn't be loaded. */
  problem: string | null
  retry(): void
  busy: boolean
  /** Why the last start was refused. */
  message: string | null
  start(scope: RunScope): Promise<void>
}

/** What an audit of the whole checklist would cover and cost, and starting it. */
export function useWholeAudit({ projectId, run, setup, onStarted }: Options): UseWholeAuditResult {
  const authToken = useStore((s) => s.authToken)
  const [loaded, setLoaded] = useState<{ offer: AuditOffer | null; problem: string | null }>({ offer: null, problem: null })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const running = isRunActive(run)
  // What decides whether an audit can start, and what is left: it is asked for again when one of these changes.
  const connected = setup.accounts.filter((a) => a.connection === 'connected').length
  const mark = [run?.id, running, setup.app?.appUrl, connected, setup.screens?.savedAt, setup.saving].join(' ')

  useEffect(() => {
    let alive = true
    getAuditOffer(projectId)
      .then((offer) => {
        if (alive) setLoaded({ offer, problem: null })
      })
      .catch((err: unknown) => {
        const isUnknownThere = err instanceof EvidenceApiError && err.status === 404
        if (alive) setLoaded({ offer: null, problem: isUnknownThere ? null : sentenceOf(err) })
      })
    return () => {
      alive = false
    }
  }, [projectId, authToken, mark, attempt])

  // Refused because a run was going already: the page shows that run, so there is nothing left to say.
  useEffect(() => {
    if (running) setMessage(null)
  }, [running])

  async function start(scope: RunScope): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      await startAudit(projectId, scope)
    } catch (err) {
      setMessage(sentenceOf(err))
    }
    try {
      await onStarted()
    } finally {
      setBusy(false)
    }
  }

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...loaded, retry, busy, message, start }
}

/** A typed platform name is asked about once the typing pauses. */
const TYPING_PAUSE_MS = 300

/**
 * What auditing a project that is about to be created would cost. Null unless its app is connected already: the box is only an
 * extra, so nothing is said when that can't be found out.
 */
export function useNewProjectOffer(platform: string, items: number): AuditOffer | null {
  const [loaded, setLoaded] = useState<{ platform: string; offer: AuditOffer } | null>(null)
  useEffect(() => {
    if (platform === '' || items === 0) {
      setLoaded(null)
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      getNewProjectOffer(platform, items)
        .then((offer) => {
          if (alive) setLoaded({ platform, offer })
        })
        .catch(() => {
          if (alive) setLoaded(null)
        })
    }, TYPING_PAUSE_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [platform, items])
  // The last answer stays while the checklists change, but never for another platform.
  return items > 0 && loaded?.platform === platform && loaded.offer.ready ? loaded.offer : null
}
