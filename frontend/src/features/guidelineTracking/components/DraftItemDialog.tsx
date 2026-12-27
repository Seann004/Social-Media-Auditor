import { useId, useState, type FormEvent } from 'react'
import Button from '../../../components/ui/Button'
import { messageOf } from '../api'
import type { NewDraftQuestion, VersionQuestion } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import { FIELD, LABEL } from './styles'

const SEVERITIES = ['critical', 'major', 'minor'] as const
const MAX_QUESTION = 2000
const MAX_CATEGORY = 200

interface DraftItemDialogProps {
  /** The question to edit; none to add a new one. */
  item: VersionQuestion | null
  categories: readonly string[]
  onSave: (fields: NewDraftQuestion) => Promise<void>
  onClose: () => void
}

/** Edits a checklist question in the draft, or adds one. Nothing reaches the library until the draft is saved. */
export default function DraftItemDialog({ item, categories, onSave, onClose }: DraftItemDialogProps) {
  const formId = useId()
  const listId = useId()
  const [text, setText] = useState(item?.itemDescription ?? '')
  const [category, setCategory] = useState(item?.category ?? '')
  const [severity, setSeverity] = useState<NewDraftQuestion['severity']>(item?.severity ?? 'major')
  const [reference, setReference] = useState(item?.reference ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!text.trim()) return setError('Write the question.')
    if (!category.trim()) return setError('Write the category.')
    setBusy(true)
    setError(null)
    try {
      await onSave({ itemDescription: text.trim(), category: category.trim(), severity, reference: reference.trim() || null })
      onClose()
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={item ? 'Edit question' : 'Add question'}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form={formId} size="sm" disabled={busy}>{busy ? 'Saving…' : 'Save to draft'}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={save} noValidate className="space-y-4">
        <div>
          <label htmlFor={`${formId}-text`} className={LABEL}>Question</label>
          <textarea id={`${formId}-text`} data-autofocus rows={3} value={text} maxLength={MAX_QUESTION} onChange={(e) => setText(e.target.value)} className={FIELD} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor={`${formId}-category`} className={LABEL}>Category</label>
            <input id={`${formId}-category`} list={listId} value={category} maxLength={MAX_CATEGORY} onChange={(e) => setCategory(e.target.value)} className={FIELD} />
            <datalist id={listId}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <div>
            <label htmlFor={`${formId}-severity`} className={LABEL}>Severity</label>
            <select id={`${formId}-severity`} value={severity} onChange={(e) => setSeverity(e.target.value as NewDraftQuestion['severity'])} className={FIELD}>
              {SEVERITIES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`${formId}-reference`} className={LABEL}>Reference (optional)</label>
          <input id={`${formId}-reference`} value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} placeholder="For example: Clause 4.2" className={FIELD} />
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}
