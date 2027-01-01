import { useState } from 'react'
import { WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { ChecklistItemStatus } from '../../../types'

interface Props {
  earlierNote: string
  onResolve: (status: ChecklistItemStatus, note: string) => Promise<void>
  onCancel?: () => void
}

const CHOICES: { value: ChecklistItemStatus; label: string }[] = [
  { value: 'compliant', label: 'Yes' },
  { value: 'non_compliant', label: 'No' },
  { value: 'partially', label: 'Partially' },
  { value: 'not_applicable', label: 'N/A' },
]

/** Choosing an answer saves it with the note. */
export default function FinalAnswerForm({ earlierNote, onResolve, onCancel }: Props) {
  const [note, setNote] = useState(earlierNote)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function choose(status: ChecklistItemStatus): Promise<void> {
    setIsSaving(true)
    setError(null)
    try {
      await onResolve(status, note)
      onCancel?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The final answer was not saved. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="mt-3">
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Resolution note" placeholder="Optional note. Add it first: choosing an answer saves both."
        className="w-full max-w-2xl text-sm text-slate-700 placeholder:text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-2 resize-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" />
      <div className="mt-2 flex flex-wrap gap-2">
        {CHOICES.map(({ value, label }) => <Button key={value} variant="secondary" size="sm" disabled={isSaving} onClick={() => void choose(value)}>{label}</Button>)}
        {onCancel && <Button variant="ghost" size="sm" disabled={isSaving} onClick={onCancel}>Cancel</Button>}
      </div>
      {error && <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-rose-600"><WarningCircle size={14} weight="fill" className="shrink-0" /> {error}</p>}
    </div>
  )
}
