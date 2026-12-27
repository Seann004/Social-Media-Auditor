import { useEffect, useState } from 'react'
import { FileXlsIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { fetchChecklistVersionItems, messageOf } from '../api'
import type { VersionQuestion } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import { BADGE } from './styles'

type Mark = 'same' | 'edited' | 'new' | 'removed'

const MARK_STYLE: Readonly<Record<Exclude<Mark, 'same'>, { label: string; badge: string }>> = {
  edited: { label: 'Edited', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  new: { label: 'New', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  removed: { label: 'Removed', badge: 'bg-rose-50 text-rose-700 ring-rose-200' },
}

interface Marked extends VersionQuestion {
  mark: Mark
}

const changed = (a: VersionQuestion, b: VersionQuestion) =>
  a.itemDescription !== b.itemDescription || a.category !== b.category || a.severity !== b.severity || (a.reference ?? '') !== (b.reference ?? '')

/** The version's questions, each marked against the version before; then those it removed. */
export function markAgainst(items: readonly VersionQuestion[], before: readonly VersionQuestion[] | null): Marked[] {
  if (!before) return items.map((i) => ({ ...i, mark: 'same' }))
  const was = new Map(before.map((i) => [i.itemId, i]))
  const kept = new Set(items.map((i) => i.itemId))
  return [
    ...items.map((i): Marked => {
      const old = was.get(i.itemId)
      return { ...i, mark: !old ? 'new' : changed(old, i) ? 'edited' : 'same' }
    }),
    ...before.filter((i) => !kept.has(i.itemId)).map((i): Marked => ({ ...i, mark: 'removed' })),
  ]
}

/** In the order categories first appear. */
function byCategory(items: readonly Marked[]): [string, Marked[]][] {
  const groups = new Map<string, Marked[]>()
  for (const item of items) groups.set(item.category, [...(groups.get(item.category) ?? []), item])
  return [...groups]
}

interface ChecklistVersionDialogProps {
  guidelineId: string
  versionId: string
  number: string
  /** The version saved just before it; null for the first. */
  previousId: string | null
  downloading: boolean
  onDownload: () => void
  onClose: () => void
}

/** One saved checklist version's questions, read-only. */
export default function ChecklistVersionDialog({ guidelineId, versionId, number, previousId, downloading, onDownload, onClose }: ChecklistVersionDialogProps) {
  const [items, setItems] = useState<Marked[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setError(null)
    Promise.all([
      fetchChecklistVersionItems(guidelineId, versionId, controller.signal),
      previousId ? fetchChecklistVersionItems(guidelineId, previousId, controller.signal) : Promise.resolve(null),
    ])
      .then(([found, before]) => !controller.signal.aborted && setItems(markAgainst(found.items, before?.items ?? null)))
      .catch((err) => !controller.signal.aborted && setError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, versionId, previousId, attempt])

  const count = items?.filter((i) => i.mark !== 'removed').length
  return (
    <Dialog title={`Checklist v${number}`} subtitle={count === undefined ? undefined : `${count} ${count === 1 ? 'question' : 'questions'}${previousId ? ', marked against the version before' : ''}`}
      size="lg" onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onDownload} disabled={downloading}><FileXlsIcon size={16} aria-hidden />Download as Excel</Button>
          <Button onClick={onClose}>Close</Button>
        </>
      )}>
      {error && (
        <div className="space-y-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setAttempt(attempt + 1)}>Try again</Button>
        </div>
      )}
      {!error && !items && <p className="text-sm text-slate-500">Loading the questions…</p>}
      {!error && items && (
        <div className="space-y-5">
          {byCategory(items).map(([category, questions]) => (
            <section key={category}>
              <h3 className="text-2xs font-semibold uppercase tracking-wide text-slate-500 mb-2 break-words">{category}</h3>
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {questions.map((q) => (
                  <li key={`${q.mark}-${q.itemId}`} aria-label={q.itemDescription} className={`px-3 py-2.5 ${q.mark === 'removed' ? 'bg-rose-50/40' : ''}`}>
                    <p className={`text-sm break-words ${q.mark === 'removed' ? 'line-through text-slate-500' : 'text-slate-900'}`}>{q.itemDescription}</p>
                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-slate-500 mt-1">
                      <span className="capitalize">{q.severity}</span>
                      {q.reference && <><span aria-hidden>·</span><span>{q.reference}</span></>}
                      {q.mark !== 'same' && <span className={`${BADGE} ${MARK_STYLE[q.mark].badge}`}>{MARK_STYLE[q.mark].label}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Dialog>
  )
}
