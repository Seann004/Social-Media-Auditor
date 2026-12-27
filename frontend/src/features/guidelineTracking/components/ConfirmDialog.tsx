import { useState, type ReactNode } from 'react'
import Button from '../../../components/ui/Button'
import { messageOf } from '../api'
import Dialog, { ErrorNote } from './Dialog'

interface ConfirmDialogProps {
  title: string
  action: string
  onConfirm: () => Promise<void>
  onClose: () => void
  /** Danger for what removes something; primary for what only adds. */
  tone?: 'danger' | 'primary'
  children: ReactNode
}

export default function ConfirmDialog({ title, action, onConfirm, onClose, tone = 'danger', children }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={title}
      onClose={onClose}
      busy={busy}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={tone} size="sm" onClick={confirm} disabled={busy}>{busy ? 'Working…' : action}</Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-600">
        {children}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Dialog>
  )
}
