import { useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import { acceptUpdate, rejectUpdate } from '../api'
import { ErrorNote } from '../components/Dialog'
import { BackLink } from '../components/PageHeader'
import { BADGE, CARD, FOCUS } from '../components/styles'
import UpdateCard from '../components/UpdateCard'
import { shownDate } from '../format'
import { versionsPath } from '../paths'
import type { AcceptUpdate, ChecklistUpdate } from '../types'
import { useUpdates } from '../useUpdates'

const DONE: Readonly<Record<ChecklistUpdate['kind'], string>> = {
  edit: 'The checklist item is updated.',
  add: 'The item is added to the checklist.',
  remove: 'The item is removed from the checklist.',
}
const DECIDED: Readonly<Record<ChecklistUpdate['kind'], string>> = { edit: 'Item changed', add: 'Item added', remove: 'Item removed' }
const NO_CATEGORIES: readonly string[] = []

/** Two answers can arrive in the wrong order. What was decided stays decided. */
function merged(now: readonly ChecklistUpdate[] | null, answer: readonly ChecklistUpdate[]): readonly ChecklistUpdate[] {
  const decided = new Map(now?.filter((u) => u.status !== 'pending').map((u) => [u.id, u]))
  return answer.map((u) => (u.status === 'pending' ? decided.get(u.id) ?? u : u))
}

/** In the order of the guideline: 2.4 before 2.10, and what has no number last. */
function byClause(a: ChecklistUpdate, b: ChecklistUpdate): number {
  if (!a.reference || !b.reference) return Number(!a.reference) - Number(!b.reference)
  return a.reference.localeCompare(b.reference, 'en', { numeric: true })
}

export default function ChecklistUpdatesPage() {
  const { id = '' } = useParams()
  const { notice } = (useLocation().state ?? {}) as { notice?: string }
  const guideline = useStore((s) => s.guidelines.find((g) => g.id === id))
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const reloadLibrary = useStore((s) => s.reloadLibraryGuideline)
  const { updates, setUpdates, error, retry } = useUpdates(id)
  const [done, setDone] = useState<string | null>(null)

  const waiting = updates?.filter((u) => u.status === 'pending').sort(byClause) ?? []
  const decided = updates?.filter((u) => u.status !== 'pending').sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? '')) ?? []

  async function accept(update: ChecklistUpdate, edit: AcceptUpdate) {
    const { suggestions } = await acceptUpdate(id, update.id, edit)
    setUpdates((now) => merged(now, suggestions))
    // The decision is saved. Only this page's copy of the checklist can still be old.
    const isFresh = await reloadLibrary(id).then(() => true, () => false)
    setDone(isFresh ? DONE[update.kind] : `${DONE[update.kind]} Reload the page to see it in the library.`)
  }

  async function reject(update: ChecklistUpdate) {
    const { suggestions } = await rejectUpdate(id, update.id)
    setDone('The checklist stays as it is.')
    setUpdates((now) => merged(now, suggestions))
  }

  return (
    <div className="max-w-[1100px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <BackLink to={versionsPath(id)}>Version history</BackLink>
      <h1 className="text-2xl font-semibold text-slate-900 tracking-tight break-words mt-2">Checklist updates</h1>
      <p className="text-slate-500 text-sm mt-1 break-words">{guideline?.name ?? 'Guideline'}</p>
      <p className="text-sm text-slate-600 mt-4 max-w-3xl">
        {isAdmin ? 'Nothing changes until you accept it. ' : 'An admin decides on each of these. '}
        New audits use the updated checklist. Running audits keep the checklist they started with.
      </p>
      <div className="space-y-5 mt-6">
        {notice && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">{notice}</p>}
        {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5">{done}</p>}
        {error && <div className="space-y-3"><ErrorNote>{error}</ErrorNote><Button variant="secondary" size="sm" onClick={retry}>Try again</Button></div>}
        {!updates && !error && <div className={`${CARD} h-64 animate-pulse`} aria-label="Loading" />}
        {updates && waiting.length === 0 && (
          <p className={`${CARD} text-sm text-slate-500 px-6 py-10 text-center`}>
            Nothing waits for a decision. When a new version changes a clause that the checklist uses, the update shows here.
          </p>
        )}
        {waiting.length > 0 && <h2 className="text-base font-semibold text-slate-900">{waiting.length} {waiting.length === 1 ? 'update waits' : 'updates wait'} for a decision</h2>}
        {waiting.map((update) => (
          <UpdateCard key={update.id} update={update} categories={guideline?.categories ?? NO_CATEGORIES} canDecide={isAdmin}
            onAccept={(edit) => accept(update, edit)} onReject={() => reject(update)} />
        ))}
        {decided.length > 0 && <Decided updates={decided} />}
      </div>
    </div>
  )
}

function Decided({ updates }: { updates: readonly ChecklistUpdate[] }) {
  return (
    <details className={CARD}>
      <summary className={`cursor-pointer px-5 md:px-6 py-4 text-sm font-semibold text-slate-700 rounded-xl ${FOCUS}`}>Decided earlier ({updates.length})</summary>
      <ul aria-label="Decided earlier" className="divide-y divide-slate-100 border-t border-slate-100">
        {updates.map(({ id, kind, status, decidedAt, reference, question, oldQuestion }) => (
          <li key={id} className="px-5 md:px-6 py-3 text-sm text-slate-700">
            <span className="flex flex-wrap items-center gap-2 mb-0.5">
              <span className={`${BADGE} ${status === 'accepted' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-50 text-slate-600 ring-slate-200'}`}>{status === 'accepted' ? DECIDED[kind] : 'Left as it was'}</span>
              <span className="text-2xs text-slate-500 tabular-nums">{decidedAt && shownDate(decidedAt)}{reference && ` · ${reference}`}</span>
            </span>
            <span className="break-words">{question ?? oldQuestion}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
