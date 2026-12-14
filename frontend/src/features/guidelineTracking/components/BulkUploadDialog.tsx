import { useId, useState } from 'react'
import Button from '../../../components/ui/Button'
import { messageOf, uploadVersion } from '../api'
import { fileSize } from '../format'
import { matchFile, type Candidate } from '../matchFile'
import Dialog, { ErrorNote } from './Dialog'
import { BADGE, FIELD, LABEL } from './styles'
import { MAX_MB, problemWith } from './UploadVersionDialog'

interface Row {
  key: string
  file: File
  /** Empty until a guideline is chosen. */
  guidelineId: string
  state: 'waiting' | 'uploading' | 'saved' | 'failed'
  detail: string | null
}

interface BulkUploadDialogProps {
  candidates: readonly Candidate[]
  onClose: () => void
}

/** Uploads the official PDFs of several guidelines at once. */
export default function BulkUploadDialog({ candidates, onClose }: BulkUploadDialogProps) {
  const id = useId()
  const [rows, setRows] = useState<readonly Row[]>([])
  const [refused, setRefused] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const ready = rows.filter((r) => r.state !== 'saved' && r.guidelineId !== '')
  const hasSaved = rows.some((r) => r.state === 'saved')

  const twice = candidates.filter((c) => ready.filter((r) => r.guidelineId === c.id).length > 1)

  const edit = (key: string, change: Partial<Row>) => setRows((now) => now.map((r) => (r.key === key ? { ...r, ...change } : r)))

  function choose(files: readonly File[]) {
    setRefused(files.flatMap((file) => problemWith(file) ?? []))
    const good = files.filter((file) => problemWith(file) === null)
    setRows((now) => [
      ...now.filter((r) => r.state === 'saved'),
      ...good.map((file): Row => ({ key: crypto.randomUUID(), file, guidelineId: matchFile(file.name, candidates) ?? '', state: 'waiting', detail: null })),
    ])
  }

  /** One after another: the server reads every page of each. */
  async function upload() {
    setBusy(true)
    for (const { key, file, guidelineId } of ready) {
      edit(key, { state: 'uploading', detail: null })
      try {
        const { version } = await uploadVersion(guidelineId, { file, label: '', placement: 'newest' })
        edit(key, { state: 'saved', detail: `Saved as version ${version.versionNo}.` })
      } catch (err) {
        edit(key, { state: 'failed', detail: messageOf(err) })
      }
    }
    setBusy(false)
  }

  return (
    <Dialog
      title="Upload PDFs"
      onClose={onClose}
      busy={busy}
      size="lg"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>{hasSaved ? 'Done' : 'Cancel'}</Button>
          <Button size="sm" onClick={() => void upload()} disabled={busy || ready.length === 0 || twice.length > 0}>
            {busy ? 'Reading the documents…' : `Upload ${ready.length} ${ready.length === 1 ? 'file' : 'files'}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor={`${id}-files`} className={LABEL}>PDF files (up to {MAX_MB} MB each)</label>
          <input id={`${id}-files`} data-autofocus type="file" multiple accept=".pdf,application/pdf" disabled={busy} onChange={(e) => choose([...(e.target.files ?? [])])}
            className={`${FIELD} file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100`} />
          <p className="text-2xs text-slate-500 mt-1.5">Choose all the official documents at once. Each becomes the newest version of its guideline.</p>
        </div>
        {refused.map((problem) => <ErrorNote key={problem}>{problem}</ErrorNote>)}
        {twice.map(({ id: guidelineId, name }) => (
          <ErrorNote key={guidelineId}>Two files are for {name}. Upload one here, and the other from its version history, where you can say which is older.</ErrorNote>
        ))}
        {rows.length > 0 && (
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
            {rows.map((row) => (
              <div key={row.key} className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 px-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm text-slate-800 break-words">{row.file.name}</p>
                  <p className="text-2xs text-slate-500 tabular-nums">{fileSize(row.file.size)}</p>
                </div>
                <div className="min-w-0 space-y-1">
                  <select aria-label={`Guideline of ${row.file.name}`} value={row.guidelineId} disabled={busy || row.state === 'saved'} onChange={(e) => edit(row.key, { guidelineId: e.target.value })} className={FIELD}>
                    <option value="">Choose a guideline…</option>
                    {candidates.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.itemCount} {c.itemCount === 1 ? 'item' : 'items'})</option>)}
                  </select>
                  {row.state === 'uploading' && <p className="text-xs text-slate-500 animate-pulse">Uploading…</p>}
                  {row.state === 'saved' && <span className={`${BADGE} bg-emerald-50 text-emerald-700 ring-emerald-200`}>{row.detail}</span>}
                  {row.state === 'failed' && <p className="text-xs text-rose-700 break-words">{row.detail}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  )
}
