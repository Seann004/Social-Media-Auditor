import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../../store/useStore'
import { EvidenceApiError, getRepoSource, saveRepoSource } from './api'
import type { RepoSourceView } from './types'

export interface RepoInput {
  repoUrl: string
  branch: string | null
}

export interface UseRepoSetupResult {
  repo: RepoSourceView | null
  state: 'loading' | 'ok' | 'error'
  /** Resolves to the server's refusal sentence, or null when saved. */
  save(input: RepoInput): Promise<string | null>
  /** Loads it again: someone else may have saved one. */
  reload(): void
}

interface Loaded {
  projectId: string
  repo: RepoSourceView | null
  failed: boolean
}

const sentence = (err: unknown): string => (err instanceof EvidenceApiError ? err.message : 'Something went wrong. Try again.')

/** Loads the saved repository of a project once, and again on reload(), and saves a new one. */
export function useRepoSetup(projectId: string, options: { enabled: boolean }): UseRepoSetupResult {
  const { enabled } = options
  const authToken = useStore((s) => s.authToken)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let alive = true
    getRepoSource(projectId)
      .then((res) => {
        if (alive) setLoaded({ projectId, repo: res.repo, failed: false })
      })
      .catch(() => {
        // What was loaded before stays, and so do the items picked beside it.
        if (alive) setLoaded((prev) => (prev?.projectId === projectId ? prev : { projectId, repo: null, failed: true }))
      })
    return () => {
      alive = false
    }
  }, [projectId, enabled, authToken, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  const save = useCallback(
    async (input: RepoInput): Promise<string | null> => {
      try {
        const res = await saveRepoSource(projectId, input)
        setLoaded({ projectId, repo: res.repo, failed: false })
        return null
      } catch (err) {
        return sentence(err)
      }
    },
    [projectId],
  )

  const current = loaded?.projectId === projectId ? loaded : null
  const state = !enabled || current === null ? 'loading' : current.failed ? 'error' : 'ok'
  return { repo: enabled ? (current?.repo ?? null) : null, state, save, reload }
}
