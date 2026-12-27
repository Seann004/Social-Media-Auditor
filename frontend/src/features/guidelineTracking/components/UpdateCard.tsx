import { useId, useState, type ReactNode } from 'react'
import Button from '../../../components/ui/Button'
import { messageOf } from '../api'
import type { AcceptUpdate, ChecklistUpdate, ChecklistUpdateChange, Severity } from '../types'
import { DirectionBadge, Parts } from './ChangeList'
import ConfirmDialog from './ConfirmDialog'
import { ErrorNote } from './Dialog'
import { BADGE, CARD, FIELD, LABEL } from './styles'

const SEVERITIES: readonly [Severity, string][] = [['critical', 'Critical'], ['major', 'Major'], ['minor', 'Minor']]
const KIND = {
  edit: { title: 'Change item', action: 'Update the checklist', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  add: { title: 'New item', action: 'Add to the checklist', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  remove: { title: 'Remove item', action: 'Remove from the checklist', badge: 'bg-rose-50 text-rose-700 ring-rose-200' },
} as const

interface Draft {
  question: string
  clauseText: string
  category: string
  severity: Severity
}

const draftOf = ({ question, clauseText, category, severity }: ChecklistUpdate): Draft => ({ question: question ?? '', clauseText: clauseText ?? '', category, severity })

/** Only what the admin changed, so that the rest stays as suggested. */
function editsIn(update: ChecklistUpdate, draft: Draft): AcceptUpdate {
  const suggested = draftOf(update)
  return {
    ...(draft.question !== suggested.question && { question: draft.question.trim() }),
    ...(draft.clauseText !== suggested.clauseText && { clauseText: draft.clauseText.trim() || null }),
    ...(draft.category !== suggested.category && { category: draft.category.trim() }),
    ...(draft.severity !== suggested.severity && { severity: draft.severity }),
  }
}

interface UpdateCardProps {
  update: ChecklistUpdate
  /** The categories the checklist has now. */
  categories: readonly string[]
  canDecide: boolean
  onAccept: (edit: AcceptUpdate) => Promise<void>
  onReject: () => Promise<void>
}

/** One suggested change to the checklist: why, the old and new text, and the decision. */
export default function UpdateCard({ update, categories, canDecide, onAccept, onReject }: UpdateCardProps) {
  const id = useId()
  const [draft, setDraft] = useState(() => draftOf(update))
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isConfirming, setIsConfirming] = useState(false)
  const { title, action, badge } = KIND[update.kind]
  const isIncomplete = update.kind !== 'remove' && (draft.question.trim() === '' || draft.category.trim() === '')

  async function decide(what: 'accept' | 'reject', work: () => Promise<void>) {
    setBusy(what)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(messageOf(err))
      setBusy(null)
    }
  }

  return (
    <article aria-labelledby={`${id}-title`} className={`${CARD} overflow-hidden`}>
      <header className="flex flex-wrap items-center gap-2 px-5 md:px-6 py-3.5 border-b border-slate-100">
        <h3 id={`${id}-title`} className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
          <span className={`${BADGE} ${badge}`}>{title}</span>{' '}
          {update.reference && <span className="break-words">{update.reference}</span>}
        </h3>
        <span className="text-xs text-slate-500 break-words">{update.category}</span>
        {update.writtenBy === 'ai' && <span className="text-2xs font-semibold text-slate-500 ml-auto" title="Check it before you accept it.">Question written by AI</span>}
      </header>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-5 px-5 md:px-6 py-5">
        <section aria-label="What changed in the guideline" className="space-y-3 min-w-0">
          <p className={LABEL}>What changed in the guideline</p>
          {update.changes.map((change, i) => <Why key={i} change={change} />)}
        </section>
        <section aria-label="The checklist item" className="space-y-4 min-w-0">
          {update.oldQuestion !== null && <Text label={update.kind === 'remove' ? 'Question' : 'Question now'}>{update.oldQuestion}</Text>}
          {update.kind === 'remove'
            ? update.oldClauseText && <Text label="Clause text">{update.oldClauseText}</Text>
            : canDecide
              ? <Fields id={id} draft={draft} categories={categories} disabled={busy !== null} onChange={(edit) => setDraft({ ...draft, ...edit })} />
              : <><Text label="New question">{update.question}</Text><Text label="New clause text">{update.clauseText}</Text></>}
        </section>
      </div>
      {canDecide && (
        <footer className="px-5 md:px-6 py-4 space-y-3 border-t border-slate-100 bg-slate-50/60">
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void decide('reject', onReject)}>{busy === 'reject' ? 'Saving…' : 'Leave as it is'}</Button>
            <Button variant={update.kind === 'remove' ? 'danger-outline' : 'primary'} size="sm" disabled={busy !== null || isIncomplete}
              onClick={() => (update.kind === 'remove' ? setIsConfirming(true) : void decide('accept', () => onAccept(editsIn(update, draft))))}>
              {busy === 'accept' ? 'Saving…' : action}
            </Button>
          </div>
        </footer>
      )}
      {isConfirming && (
        <ConfirmDialog title="Remove this item?" action="Remove item" onClose={() => setIsConfirming(false)} onConfirm={() => onAccept({})}>
          <p><strong className="text-slate-800">{update.oldQuestion}</strong></p>
          <p>It is removed from your draft. You can bring it back on the Checklist versions page until you save. Running audits keep it.</p>
        </ConfirmDialog>
      )}
    </article>
  )
}

function Why({ change: { clause, parts, direction, reason } }: { change: ChecklistUpdateChange }) {
  return (
    <div className="text-sm text-slate-700">
      <p className="flex flex-wrap items-center gap-2 mb-1">
        {direction && <DirectionBadge direction={direction} />}
        {clause && <span className="text-2xs font-semibold text-slate-600">{clause}</span>}
      </p>
      <p className="break-words"><Parts parts={parts} /></p>
      {reason && <p className="text-xs text-slate-500 mt-1 break-words">{reason}</p>}
    </div>
  )
}

function Text({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null
  return (
    <div>
      <p className={LABEL}>{label}</p>
      <p className="text-sm text-slate-700 whitespace-pre-line break-words">{children}</p>
    </div>
  )
}

interface FieldsProps {
  id: string
  draft: Draft
  categories: readonly string[]
  disabled: boolean
  onChange: (edit: Partial<Draft>) => void
}

/** Tall enough for the text it starts with, within reason. */
const rowsFor = (text: string): number => Math.min(10, Math.max(2, Math.ceil(text.length / 55)))

function Fields({ id, draft, categories, disabled, onChange }: FieldsProps) {
  const [rows] = useState({ question: rowsFor(draft.question), clauseText: rowsFor(draft.clauseText) })
  return (
    <>
      <div>
        <label htmlFor={`${id}-question`} className={LABEL}>New question</label>
        <textarea id={`${id}-question`} rows={rows.question} maxLength={2000} value={draft.question} disabled={disabled} onChange={(e) => onChange({ question: e.target.value })} className={FIELD} />
      </div>
      <div>
        <label htmlFor={`${id}-clause`} className={LABEL}>New clause text</label>
        <textarea id={`${id}-clause`} rows={rows.clauseText} maxLength={20_000} value={draft.clauseText} disabled={disabled} onChange={(e) => onChange({ clauseText: e.target.value })} className={FIELD} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_10rem] gap-4">
        <div>
          <label htmlFor={`${id}-category`} className={LABEL}>Category</label>
          <input id={`${id}-category`} list={`${id}-categories`} maxLength={200} value={draft.category} disabled={disabled} onChange={(e) => onChange({ category: e.target.value })} className={FIELD} />
          <datalist id={`${id}-categories`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <div>
          <label htmlFor={`${id}-severity`} className={LABEL}>Severity</label>
          <select id={`${id}-severity`} value={draft.severity} disabled={disabled} onChange={(e) => onChange({ severity: e.target.value as Severity })} className={FIELD}>
            {SEVERITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>
    </>
  )
}
