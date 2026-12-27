import { useState } from 'react'
import { useParams } from 'react-router-dom'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import {
  addDraftItem, bringBackDraftItem, discardDraft, editDraftItem, messageOf, removeDraftItem, restoreChecklistVersion, saveDraft,
} from '../api'
import ChecklistVersionList from '../components/ChecklistVersionList'
import ConfirmDialog from '../components/ConfirmDialog'
import { ErrorNote } from '../components/Dialog'
import DraftEditor from '../components/DraftEditor'
import DraftItemDialog from '../components/DraftItemDialog'
import { BackLink } from '../components/PageHeader'
import { CARD } from '../components/styles'
import { questionChanges } from '../format'
import { versionsPath } from '../paths'
import type { ChecklistDraft, ChecklistVersionSummary, VersionQuestion } from '../types'
import { useChecklistVersions } from '../useChecklistVersions'
import { exportChecklistVersion } from '../versionExcel'

type Open =
  | { kind: 'edit'; item: VersionQuestion }
  | { kind: 'add' }
  | { kind: 'save' }
  | { kind: 'discard' }
  | { kind: 'restore'; version: ChecklistVersionSummary }

/** A restore is always saved as the next minor version, even when a newer PDF waits. */
const nextMinor = (number: string): string => {
  const [major, minor] = number.split('.').map(Number)
  return `${major}.${minor + 1}`
}

/** Starts afresh for each guideline. */
export default function ChecklistVersionsPage() {
  const { id = '' } = useParams()
  return <ChecklistOf key={id} id={id} />
}

function ChecklistOf({ id }: { id: string }) {
  const guideline = useStore((s) => s.guidelines.find((g) => g.id === id))
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const { list, setList, draft, setDraft, error, reload } = useChecklistVersions(id, isAdmin)
  const [open, setOpen] = useState<Open | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ failed: boolean; text: string } | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)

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

  /** After a save or a restore: the library shows the new checklist. */
  async function saved(work: () => Promise<{ saved: { number: string }; list: typeof list }>, text: (n: string) => string) {
    const done = await work()
    setList(done.list)
    // The saved draft is gone: hide its bar now, not only once the draft has been read again.
    setDraft((shown) => (shown ? { ...shown, hasChanges: false } : shown))
    setSaid({ failed: false, text: text(done.saved.number) })
    reload()
    void useStore.getState().reloadLibraryGuideline(id)
  }

  async function download(version: ChecklistVersionSummary) {
    if (!guideline) return
    setDownloading(version.id)
    setSaid(null)
    try {
      await exportChecklistVersion(guideline, version.id)
    } catch {
      setSaid({ failed: true, text: "Couldn't download that version. Try again." })
    } finally {
      setDownloading(null)
    }
  }

  const current = list?.versions[0] ?? null
  return (
    <div className="max-w-[1100px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <BackLink to={versionsPath(id)}>Versions</BackLink>
      <div className="mt-2 mb-6 min-w-0">
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Checklist versions</h1>
        <p className="text-slate-500 text-sm mt-1 break-words">
          {guideline?.name ?? 'Guideline'}{current ? ` · the library uses v${current.number}` : ''}
        </p>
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
          {isAdmin && draft?.hasChanges && (
            <section aria-label="Unsaved changes" className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 shadow-sm">
              <p className="text-sm text-amber-900"><span className="font-semibold">Unsaved changes:</span> {questionChanges(draft.changes)}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: 'discard' })} disabled={busy}>Discard</Button>
                <Button size="sm" onClick={() => setOpen({ kind: 'save' })} disabled={busy}>Save as v{draft.next}</Button>
              </div>
            </section>
          )}
          <section aria-labelledby="saved-title" className={CARD}>
            <h2 id="saved-title" className="text-base font-semibold text-slate-900 px-5 md:px-6 py-4 border-b border-slate-100">Saved versions</h2>
            {list.versions.length === 0 ? (
              <p className="text-sm text-slate-500 px-5 md:px-6 py-8 text-center">This guideline has no checklist questions yet.</p>
            ) : (
              <ChecklistVersionList versions={list.versions} isAdmin={isAdmin} busy={busy} downloading={downloading}
                onDownload={download} onRestore={(version) => setOpen({ kind: 'restore', version })} />
            )}
          </section>
          {isAdmin && draft && (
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
        </ConfirmDialog>
      )}
      {open?.kind === 'discard' && (
        <ConfirmDialog title="Discard your changes?" action="Discard changes" onClose={() => setOpen(null)}
          onConfirm={async () => setDraft(await discardDraft(id))}>
          <p>Every unsaved change to the checklist is thrown away. This cannot be undone.</p>
        </ConfirmDialog>
      )}
      {open?.kind === 'restore' && (
        <ConfirmDialog title={`Restore checklist v${open.version.number}?`} action={`Restore as v${current ? nextMinor(current.number) : ''}`} tone="primary" onClose={() => setOpen(null)}
          onConfirm={() => saved(() => restoreChecklistVersion(id, open.version.id), (n) => `Restored v${open.version.number} as v${n}.`)}>
          <p>Its questions become the library's checklist again, saved as a new version. Nothing is deleted: every version stays in the list.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
