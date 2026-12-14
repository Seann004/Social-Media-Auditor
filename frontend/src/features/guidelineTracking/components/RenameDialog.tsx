import { useId, useState, type FormEvent } from 'react'
import Button from '../../../components/ui/Button'
import { messageOf } from '../api'
import type { GuidelineVersion } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import { FIELD, LABEL } from './styles'

export const MAX_LABEL_CHARS = 80

interface RenameDialogProps {
  version: GuidelineVersion
  onSave: (label: string) => Promise<void>
  onClose: () => void
}

export default function RenameDialog({ version, onSave, onClose }: RenameDialogProps) {
  const formId = useId()
  const [label, setLabel] = useState(version.label ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onSave(label.trim())
      onClose()
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={`Rename version ${version.versionNo}`}
      onClose={onClose}
      busy={busy}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form={formId} size="sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={save} className="space-y-3">
        <div>
          <label htmlFor={`${formId}-name`} className={LABEL}>Name</label>
          <input id={`${formId}-name`} data-autofocus value={label} onChange={(e) => setLabel(e.target.value)} maxLength={MAX_LABEL_CHARS} placeholder="For example: 2025 edition" className={FIELD} />
          <p className="text-2xs text-slate-500 mt-1.5">Shown beside the version number. Leave it empty for no name.</p>
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}
