import { useCallback, useEffect, useState } from 'react'
import { fetchChecklistDraft, fetchChecklistVersions, messageOf } from './api'
import type { ChecklistDraft, ChecklistVersionList } from './types'

/** A guideline's saved checklist versions and, for admins, the draft. `reload` reads both again. */
export function useChecklistVersions(guidelineId: string, withDraft: boolean) {
  const [list, setList] = useState<ChecklistVersionList | null>(null)
  const [draft, setDraft] = useState<ChecklistDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setError(null)
    Promise.all([fetchChecklistVersions(guidelineId, controller.signal), withDraft ? fetchChecklistDraft(guidelineId, controller.signal) : Promise.resolve(null)])
      .then(([versions, current]) => {
        if (controller.signal.aborted) return
        setList(versions)
        setDraft(current)
      })
      .catch((err: unknown) => !controller.signal.aborted && setError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, withDraft, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { list, setList, draft, setDraft, error, reload }
}
