import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchWork, previewWork, saveWork } from './api'
import { changeOf, draftOf, isChanged, rebase, type WorkDraft } from './sectionTicks'
import { isHeadWork, type ChangeEffects, type Work } from './types'

/** What is saved, and the ticks on top of it. The draft is null for an auditor and on a server without the feature. */
interface Loaded {
  work: Work
  saved: WorkDraft | null
  draft: WorkDraft | null
}

export interface Assignments {
  work: Work | null
  draft: WorkDraft | null
  isDirty: boolean
  isLoading: boolean
  isSaving: boolean
  /** Why the work could not be read. */
  error: string | null
  /** Why the last preview or save was refused. The ticks are kept. */
  saveError: string | null
  change: (edit: (draft: WorkDraft) => WorkDraft) => void
  /** Null when the server refused; `saveError` says why. */
  preview: () => Promise<ChangeEffects | null>
  save: () => Promise<boolean>
  /** Reads the work again and drops the unsaved ticks. */
  reload: () => Promise<void>
  /** Reads the work again and keeps the unsaved ticks on top. */
  refresh: () => Promise<void>
  discard: () => void
}

const messageOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.')
const isMissing = (err: unknown): boolean => (err as { status?: number } | null)?.status === 404

export function useAssignments(projectId: string | undefined, auditorIds: readonly string[]): Assignments {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const generation = useRef(0)
  const people = useRef(auditorIds)
  people.current = auditorIds
  const peopleKey = auditorIds.join()

  const put = useCallback((work: Work, keepTicks: boolean) => {
    setLoaded((before) => {
      if (!isHeadWork(work)) return { work, saved: null, draft: null }
      const saved = draftOf(work, people.current)
      const draft = keepTicks && before?.draft && before.saved ? rebase(before.draft, before.saved, saved) : saved
      return { work, saved, draft }
    })
  }, [])

  const read = useCallback(async (keepTicks: boolean) => {
    if (!projectId) return
    const mine = ++generation.current
    setIsLoading(true)
    setError(null)
    try {
      // A server from before this feature doesn't know the address.
      const work = await fetchWork(projectId).catch((err: unknown): Work => { if (isMissing(err)) return { available: false }; throw err })
      if (mine !== generation.current) return
      put(work, keepTicks)
      if (!keepTicks) setSaveError(null)
    } catch (err) {
      if (mine === generation.current) setError(messageOf(err))
    } finally {
      if (mine === generation.current) setIsLoading(false)
    }
  }, [projectId, put])

  const reload = useCallback(() => read(false), [read])
  const refresh = useCallback(() => read(true), [read])

  useEffect(() => {
    setLoaded(null)
    void read(false)
    return () => { generation.current++ }
  }, [read])

  // An auditor joined or left: in a project that was never divided, the ticks follow.
  useEffect(() => {
    setLoaded((before) => {
      if (!before || !isHeadWork(before.work) || !before.saved || !before.draft) return before
      const saved = draftOf(before.work, people.current)
      return { ...before, saved, draft: rebase(before.draft, before.saved, saved) }
    })
  }, [peopleKey])

  const change = useCallback((edit: (draft: WorkDraft) => WorkDraft) => {
    setLoaded((before) => (before?.draft ? { ...before, draft: edit(before.draft) } : before))
  }, [])

  const discard = useCallback(() => {
    setSaveError(null)
    setLoaded((before) => (before ? { ...before, draft: before.saved } : before))
  }, [])

  async function ask<T>(run: (projectId: string, change: ReturnType<typeof changeOf>) => Promise<T>): Promise<T | null> {
    if (!projectId || !loaded?.draft || !isHeadWork(loaded.work)) return null
    setIsSaving(true)
    setSaveError(null)
    try {
      return await run(projectId, changeOf(loaded.work, loaded.draft, auditorIds))
    } catch (err) {
      setSaveError(messageOf(err))
      return null
    } finally {
      setIsSaving(false)
    }
  }

  async function save(): Promise<boolean> {
    const work = await ask(saveWork)
    if (work === null) return false
    generation.current++ // a read that started before the save is out of date
    setIsLoading(false)
    put(work, false)
    return true
  }

  const isDirty = useMemo(() => Boolean(loaded?.saved && loaded.draft && isChanged(loaded.saved, loaded.draft)), [loaded])
  return {
    work: loaded?.work ?? null, draft: loaded?.draft ?? null, isDirty, isLoading: isLoading && projectId !== undefined, isSaving, error, saveError,
    change, preview: () => ask(previewWork), save, reload, refresh, discard,
  }
}
