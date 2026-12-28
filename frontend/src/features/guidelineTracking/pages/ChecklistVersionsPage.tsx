import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CircleNotchIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import {
  addDraftItem, bringBackDraftItem, decideRemoval, discardDraft, editDraftItem, messageOf, redoUpdateChange, removeDraftItem, saveDraft, undoUpdateChange,
} from '../api'
import ChangesWithoutQuestion from '../components/ChangesWithoutQuestion'
import ConfirmDialog from '../components/ConfirmDialog'
import { ErrorNote } from '../components/Dialog'
import DraftEditor from '../components/DraftEditor'
import DraftItemDialog from '../components/DraftItemDialog'
import { BackLink } from '../components/PageHeader'
import { CARD, FOCUS } from '../components/styles'
import UpdateReview from '../components/UpdateReview'
import { questionChanges } from '../format'
import { versionsPath } from '../paths'
import { price, undecided, withoutQuestion } from '../review'
import type { ChecklistDraft, VersionQuestion } from '../types'
import { useChecklistUpdate } from '../useChecklistUpdate'
import { useChecklistVersions } from '../useChecklistVersions'

type Open =
  | { kind: 'edit'; item: VersionQuestion }
  | { kind: 'add' }
  | { kind: 'save' }
  | { kind: 'discard' }

/** Starts afresh for each guideline. */
export default function ChecklistVersionsPage() {
  const { id = '' } = useParams()
  return <ChecklistOf key={id} id={id} />
}

function ChecklistOf({ id }: { id: string }) {
  const guideline = useStore((s) => s.guidelines.find((g) => g.id === id))
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const { list, setList, draft, setDraft, error, reload } = useChecklistVersions(id, isAdmin)
  const { job, setJob, reload: reloadUpdate, isLoaded, error: updateError } = useChecklistUpdate(id)
  const [open, setOpen] = useState<Open | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ failed: boolean; text: string } | null>(null)

  /** A draft change made on the page itself: its failure shows on the page. */
  async function change(work: () => Promise<ChecklistDraft>) {
    setBusy(true)
    setSaid(null)
    try {
      setDraft(await work())
    } catch (err) {
      setSaid({ failed: true, text: messageOf(err) })
    } finally {
      setBusy(false)
    }
  }

  const wasRunning = useRef(false)
  useEffect(() => {
    // A finished update has put its result in the draft.
    if (wasRunning.current && job?.status !== 'running') reload()
    wasRunning.current = job?.status === 'running'
  }, [job?.status, reload])

  /** A decision on what the AI update did. Without anything left of it, the review is over. */
  const decide = (work: () => ReturnType<typeof undoUpdateChange>) => change(async () => {
    const { update, draft: left } = await work()
    setJob(update)
    if (update?.status === 'nothing_changed') setSaid({ failed: false, text: `Checked against version ${update.to.versionNo}, nothing to change.${list?.versions[0] ? ` The checklist stays v${list.versions[0].number}.` : ''}` })
    return left
  })

  /** After a save: the library shows the new checklist. */
  async function saved(work: () => Promise<{ saved: { number: string }; list: typeof list }>, text: (n: string) => string) {
    const done = await work()
    setList(done.list)
    // The saved draft is gone: hide its bar now, not only once the draft has been read again.
    setDraft((shown) => (shown ? { ...shown, hasChanges: false } : shown))
    setSaid({ failed: false, text: text(done.saved.number) })
    reload()
    reloadUpdate()
    void useStore.getState().reloadLibraryGuideline(id)
  }

  const current = list?.versions[0] ?? null
  const isReview = isAdmin && job?.status === 'review' && job.result !== null
  const isRunning = job?.status === 'running'
  const waiting = isReview ? undecided(job) : 0
  // Without knowing whether a review waits, editing or saving could undo what is reviewed.
  const isKnown = isLoaded && updateError === null
  const isDone = isReview && draft !== null && !draft.hasChanges && waiting === 0
  return (
    <div className="max-w-[1100px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <BackLink to={versionsPath(id)}>Versions</BackLink>
      <div className="mt-2 mb-6 min-w-0">
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Edit checklist</h1>
        <p className="text-slate-500 text-sm mt-1 break-words">
          {guideline?.name ?? 'Guideline'}{current ? ` · the library uses v${current.number}` : ''}
        </p>
        {!isAdmin && (
          <p className="text-sm text-slate-600 mt-3">
            Only admins edit the checklist. Its saved versions are listed on the{' '}
            <Link to={versionsPath(id)} className={`font-semibold text-blue-600 hover:text-blue-700 underline rounded ${FOCUS}`}>Versions page</Link>.
          </p>
        )}
      </div>

      {error && (
        <div className="space-y-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={reload}>Try again</Button>
        </div>
      )}
      {!error && !list && (
        <div className="space-y-5 animate-pulse" aria-label="Loading">
          <div className={`${CARD} h-40`} />
          <div className={`${CARD} h-64`} />
        </div>
      )}
      {list && (
        <div className="space-y-5">
          {said && (said.failed ? <ErrorNote>{said.text}</ErrorNote> : (
            <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5">{said.text}</p>
          ))}
          {isAdmin && updateError && (
            <div className="space-y-3">
              <ErrorNote>{updateError}</ErrorNote>
              <Button variant="secondary" size="sm" onClick={reloadUpdate}>Try again</Button>
            </div>
          )}
          {isKnown && isDone && (
            <section aria-label="Finish the review" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
              <p className="text-sm text-blue-900">The checklist is the same as before this update. Look at what was not judged, then finish the review.</p>
              <Button size="sm" disabled={busy} onClick={() => void change(async () => { const left = await discardDraft(id); reloadUpdate(); return left })}>Finish review</Button>
            </section>
          )}
          {isAdmin && isKnown && draft && !isDone && (draft.hasChanges || isReview) && (
            <section aria-label="Unsaved changes" className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 shadow-sm">
              <p className="text-sm text-amber-900"><span className="font-semibold">Unsaved changes:</span> {questionChanges(draft.changes)}{waiting > 0 ? ` · ${waiting} suggested ${waiting === 1 ? 'removal' : 'removals'} to decide` : ''}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: 'discard' })} disabled={busy}>Discard</Button>
                <Button size="sm" onClick={() => setOpen({ kind: 'save' })} disabled={busy || !draft.hasChanges}>Save as v{draft.next}</Button>
              </div>
            </section>
          )}
          {isAdmin && isRunning && (
            <p className={`${CARD} flex items-center gap-2 text-sm text-slate-700 px-5 md:px-6 py-5`}>
              <CircleNotchIcon size={16} weight="bold" className="shrink-0 animate-spin text-blue-600" aria-hidden />
              {job.kind === 'create' ? 'The checklist is being created with AI.' : 'The checklist is being updated with AI. It cannot be edited until that is finished.'} You can leave this page.
            </p>
          )}
          {list.versions.length === 0 && !isReview && !isRunning && (
            <p className={`${CARD} text-sm text-slate-500 px-5 md:px-6 py-8 text-center`}>This guideline has no checklist questions yet.</p>
          )}
          {isReview && isKnown && draft && (
            <UpdateReview guidelineId={id} job={job} draft={draft} busy={busy}
              onAdd={() => setOpen({ kind: 'add' })}
              onEdit={(item) => setOpen({ kind: 'edit', item })}
              onUndo={(itemId) => void decide(() => undoUpdateChange(id, itemId))}
              onRedo={(itemId) => void decide(() => redoUpdateChange(id, itemId))}
              onRemove={(itemId) => void change(() => removeDraftItem(id, itemId))}
              onDecide={(itemId, decision) => void decide(() => decideRemoval(id, itemId, decision))} />
          )}
          {isAdmin && draft && isKnown && job?.status === 'nothing_changed' && job.result && (
            <ChangesWithoutQuestion guidelineId={id} job={job} outcomes={withoutQuestion(job.result)} textOf={(itemId) => draft.items.find((i) => i.itemId === itemId)?.itemDescription} />
          )}
          {isAdmin && draft && isKnown && !isReview && !isRunning && (
            <DraftEditor draft={draft} busy={busy}
              onAdd={() => setOpen({ kind: 'add' })}
              onEdit={(item) => setOpen({ kind: 'edit', item })}
              onRemove={(item) => change(() => removeDraftItem(id, item.itemId))}
              onBringBack={(item) => change(() => bringBackDraftItem(id, item.itemId))} />
          )}
        </div>
      )}

      {open?.kind === 'edit' && draft && (
        <DraftItemDialog item={open.item} categories={draft.categories} onClose={() => setOpen(null)}
          onSave={async (fields) => setDraft(await editDraftItem(id, open.item.itemId, fields))} />
      )}
      {open?.kind === 'add' && draft && (
        <DraftItemDialog item={null} categories={draft.categories} onClose={() => setOpen(null)}
          onSave={async (fields) => setDraft(await addDraftItem(id, fields))} />
      )}
      {open?.kind === 'save' && draft && (
        <ConfirmDialog title={`Save checklist v${draft.next}?`} action={`Save v${draft.next}`} tone="primary" onClose={() => setOpen(null)}
          onConfirm={() => saved(() => saveDraft(id), (n) => `Saved checklist v${n}.`)}>
          <p>The library will use these questions from now on ({questionChanges(draft.changes)}). New audits copy them; running audits keep theirs.</p>
          {waiting > 0 && <p>{waiting} suggested {waiting === 1 ? 'removal is not decided. That question stays.' : 'removals are not decided. Those questions stay.'}</p>}
        </ConfirmDialog>
      )}
      {open?.kind === 'discard' && (
        <ConfirmDialog title="Discard your changes?" action="Discard changes" onClose={() => setOpen(null)}
          onConfirm={async () => { setDraft(await discardDraft(id)); reloadUpdate() }}>
          <p>Every unsaved change to the checklist is thrown away. This cannot be undone.</p>
          {isReview && <p>The result of the AI update is thrown away too{job.costUsd === null ? '' : `, which cost ${price(job.costUsd)}`}. A new update is paid for again.</p>}
        </ConfirmDialog>
      )}
    </div>
  )
}
