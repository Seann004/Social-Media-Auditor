import { useId, useState, type FormEvent } from 'react'
import Button from '../../../components/ui/Button'
import { guidelineFileTypeError } from '../../generator/fileType'
import { messageOf, TrackingApiError } from '../api'
import { fileSize } from '../format'
import type { UploadRequest } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import { MAX_LABEL_CHARS } from './RenameDialog'
import { FIELD, FOCUS, LABEL } from './styles'

/** The same limit as the server's (MAX_DOCUMENT_BYTES), checked first so nobody waits for an upload that is refused. */
export const MAX_MB = 30

interface UploadVersionDialogProps {
  /** The name of a guideline that does not exist yet: the PDF makes it. */
  creates?: string
  hasVersions: boolean
  /** The official address, to fetch the newest edition from by hand. */
  sourceUrl: string | null
  onUpload: (request: UploadRequest) => Promise<void>
  onClose: () => void
}

export const problemWith = (file: File): string | null =>
  guidelineFileTypeError(file.name, 'pdf') ?? (file.size > MAX_MB * 1024 * 1024 ? `"${file.name}" is larger than ${MAX_MB} MB.` : null)

export default function UploadVersionDialog({ creates, hasVersions, sourceUrl, onUpload, onClose }: UploadVersionDialogProps) {
  const formId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [label, setLabel] = useState('')
  const [placement, setPlacement] = useState<UploadRequest['placement']>('newest')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** It seems to be another document: only a second yes saves it. */
  const [warning, setWarning] = useState<string | null>(null)

  function choose(chosen: File | undefined) {
    const problem = chosen ? problemWith(chosen) : null
    setFile(chosen && !problem ? chosen : null)
    setError(problem)
    setWarning(null)
  }

  async function upload(e: FormEvent) {
    e.preventDefault()
    if (!file || busy) return
    setBusy(true)
    setError(null)
    try {
      await onUpload({ file, label: label.trim(), placement, ...(warning ? { anyway: true } : {}) })
      onClose()
    } catch (err) {
      if (err instanceof TrackingApiError && err.needsAnyway) setWarning(err.message)
      else setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={creates ? 'Upload the PDF' : 'Upload new version'}
      subtitle={creates}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form={formId} size="sm" disabled={!file || busy} title={file ? undefined : 'Choose a PDF file first'}>
            {busy ? 'Reading the document…' : warning ? 'Upload anyway' : creates ? 'Create guideline' : 'Upload'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={upload} className="space-y-4">
        {sourceUrl && (
          <p className="text-sm text-slate-600">
            Download the newest edition from the official website first:{' '}
            <a href={sourceUrl} target="_blank" rel="noreferrer" className={`font-medium text-blue-600 hover:text-blue-700 break-words rounded-sm ${FOCUS}`}>{sourceUrl}</a>
          </p>
        )}
        <div>
          <label htmlFor={`${formId}-file`} className={LABEL}>PDF file (up to {MAX_MB} MB)</label>
          <input
            id={`${formId}-file`}
            data-autofocus
            type="file"
            accept=".pdf,application/pdf"
            disabled={busy}
            onChange={(e) => choose(e.target.files?.[0])}
            className={`${FIELD} file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100`}
          />
          {file && <p className="text-2xs text-slate-500 mt-1.5 tabular-nums">{fileSize(file.size)}</p>}
        </div>
        <div>
          <label htmlFor={`${formId}-label`} className={LABEL}>{creates ? 'Name of this version (optional)' : 'Name (optional)'}</label>
          <input id={`${formId}-label`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={MAX_LABEL_CHARS} disabled={busy} placeholder="For example: 2025 edition" className={FIELD} />
        </div>
        {hasVersions && (
          <fieldset disabled={busy}>
            <legend className={LABEL}>Where does it belong?</legend>
            <div className="space-y-2">
              {([
                ['newest', 'Newer than every version here', 'It becomes the latest version.'],
                ['oldest', 'Earlier than every version here', 'It becomes version 1, so later versions can be compared with it.'],
              ] as const).map(([value, title, hint]) => (
                <label key={value} className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input type="radio" name={`${formId}-place`} checked={placement === value} onChange={() => { setPlacement(value); setWarning(null) }} className="mt-1.5 accent-blue-600" />
                  <span>{title}<span className="block text-2xs text-slate-500">{hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {warning && (
          <div role="alert" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
            <p className="font-semibold">Is this the right document?</p>
            <p className="mt-1 break-words">{warning}</p>
          </div>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}
