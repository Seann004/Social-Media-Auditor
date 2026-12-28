import type { ReactNode } from 'react'
import { ArrowUUpLeftIcon, ArrowUUpRightIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { ReviewKind, ReviewRow } from '../review'
import type { ChecklistUpdateJob, VersionQuestion } from '../types'
import GuidelineEvidence from './GuidelineEvidence'
import { BADGE } from './styles'

const GREY = 'bg-slate-50 text-slate-600 ring-slate-200'
const KIND: Readonly<Record<ReviewKind, { label: string; tone: string }>> = {
  changed: { label: 'Changed', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  new: { label: 'New', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  remove: { label: 'Remove?', tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
  clause_updated: { label: 'Clause updated', tone: 'bg-blue-50 text-blue-700 ring-blue-200' },
  same: { label: 'Same', tone: GREY },
  own: { label: 'Added by you', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
}
const DONE = { undone: 'Undone', removed: 'Removed', kept: 'Kept' } as const

const capital = (word: string) => word[0].toUpperCase() + word.slice(1)
const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export interface ReviewActions {
  busy: boolean
  onEdit: (question: VersionQuestion) => void
  onUndo: (itemId: string) => void
  /** Uses an undone change after all. */
  onRedo: (itemId: string) => void
  /** Takes a question you added yourself out again. */
  onRemove: (itemId: string) => void
  onDecide: (itemId: string, decision: 'remove' | 'keep') => void
}

interface ReviewCardProps extends ReviewActions {
  guidelineId: string
  job: ChecklistUpdateJob
  row: ReviewRow
}

/** One question of the review: what it was, what it is now, and which change of the guideline is behind it. */
export default function ReviewCard({ guidelineId, job, row, busy, onEdit, onUndo, onRedo, onRemove, onDecide }: ReviewCardProps) {
  const { kind, decision, question, isEdited } = row
  const [done, was] = [decision?.decision, decision?.was ?? null]
  const badge = done === 'undone' || done === 'removed' || done === 'kept' ? { label: DONE[done], tone: GREY } : KIND[kind]
  const hasOld = kind === 'changed' && was !== null && done !== 'undone' && was.itemDescription !== question.itemDescription
  const isOut = done === 'removed' || (kind === 'new' && done === 'undone')
  const canUndo = done === 'applied' && (kind === 'changed' || kind === 'new' || kind === 'clause_updated')
  return (
    <li aria-label={question.itemDescription} className="px-5 md:px-6 py-4 space-y-2.5">
      <p className="flex flex-wrap items-center gap-1.5 text-2xs text-slate-500">
        <span className={`${BADGE} ${badge.tone}`}>{badge.label}</span>
        {decision?.notJudged && <span className={`${BADGE} bg-amber-50 text-amber-700 ring-amber-200`}>Not judged</span>}
        {isEdited && <span className={`${BADGE} ${GREY}`}>Edited by you</span>}
        <span>{question.category}</span><span aria-hidden>·</span><span>{capital(question.severity)}</span>
        {question.reference && <><span aria-hidden>·</span><span>{question.reference}</span></>}
      </p>
      {hasOld && <Line name="Was"><span className="text-slate-500">{was.itemDescription}</span></Line>}
      <Line name={hasOld ? 'Now' : null}>
        {isOut ? <s className="text-slate-400">{question.itemDescription}</s> : <span className="font-medium text-slate-900">{question.itemDescription}</span>}
      </Line>
      {was && done !== 'undone' && <FieldChanges was={was} now={question} />}
      {kind === 'new' && !isOut && <NewFields question={question} />}
      {decision?.reason && <Line name="Why">{decision.reason}</Line>}
      {decision && decision.changes.length > 0 && (
        <Line name="Guideline"><div className="space-y-3">{decision.changes.map((c) => <GuidelineEvidence key={c.id} guidelineId={guidelineId} job={job} change={c} />)}</div></Line>
      )}
      {kind === 'new' && decision?.changes.length === 0 && question.verbatimClauseText && (
        <Line name="Guideline"><blockquote className="border-l-2 border-slate-200 pl-3">{question.verbatimClauseText}</blockquote></Line>
      )}
      {kind === 'remove' && <Usage usage={job.usage[question.itemId]} />}
      <div className="flex flex-wrap gap-2 pt-0.5">
        {kind === 'remove' && done !== 'removed' && <Button variant="danger-outline" size="xs" disabled={busy} onClick={() => onDecide(question.itemId, 'remove')}>Remove</Button>}
        {kind === 'remove' && done !== 'kept' && <Button variant="secondary" size="xs" disabled={busy} onClick={() => onDecide(question.itemId, 'keep')}>Keep</Button>}
        {!isOut && kind !== 'remove' && <Button variant="secondary" size="xs" disabled={busy} onClick={() => onEdit(question)}><PencilSimpleIcon size={13} aria-hidden />Edit</Button>}
        {canUndo && <Button variant="ghost" size="xs" disabled={busy} onClick={() => onUndo(question.itemId)}><ArrowUUpLeftIcon size={13} aria-hidden />Undo</Button>}
        {done === 'undone' && <Button variant="secondary" size="xs" disabled={busy} onClick={() => onRedo(question.itemId)}><ArrowUUpRightIcon size={13} aria-hidden />Use it again</Button>}
        {kind === 'own' && <Button variant="danger-outline" size="xs" disabled={busy} onClick={() => onRemove(question.itemId)}>Remove</Button>}
      </div>
    </li>
  )
}

function Line({ name, children }: { name: string | null; children: ReactNode }) {
  if (name === null) return <div className="text-sm text-slate-700 break-words">{children}</div>
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[5rem_minmax(0,1fr)] gap-x-3 text-sm text-slate-700">
      <p className="text-xs font-semibold text-slate-500 sm:pt-0.5">{name}</p>
      <div className="min-w-0 break-words">{children}</div>
    </div>
  )
}

/** The other fields that changed with the question. */
function FieldChanges({ was, now }: { was: VersionQuestion; now: VersionQuestion }) {
  const changed = [
    { name: 'Clause', from: was.reference ?? 'none', to: now.reference ?? 'none' },
    { name: 'Severity', from: capital(was.severity), to: capital(now.severity) },
    { name: 'Category', from: was.category, to: now.category },
    { name: 'Name', from: was.itemName ?? 'none', to: now.itemName ?? 'none' },
    { name: 'Answers', from: was.answerOptions ?? 'none', to: now.answerOptions ?? 'none' },
  ].filter(({ from, to }) => from !== to)
  const long = [
    { name: 'Help', from: was.helpText, to: now.helpText },
    { name: 'Quote', from: was.verbatimClauseText, to: now.verbatimClauseText },
  ].filter(({ from, to }) => (from ?? '') !== (to ?? ''))
  return (
    <>
      {changed.map(({ name, from, to }) => <Line key={name} name={name}>{`${from} → ${to}`}</Line>)}
      {long.map(({ name, from, to }) => (
        <Line key={name} name={name}>
          {from && <p className="whitespace-pre-line text-slate-500 line-through decoration-slate-300">{from}</p>}
          {to ? <p className="whitespace-pre-line">{to}</p> : <p className="text-slate-500">Taken out</p>}
        </Line>
      ))}
    </>
  )
}

/** What auditors see with a new question, besides its text. */
function NewFields({ question: { itemName, helpText, answerOptions } }: { question: VersionQuestion }) {
  const fields = [{ name: 'Name', text: itemName }, { name: 'Help', text: helpText }, { name: 'Answers', text: answerOptions }]
  return <>{fields.map(({ name, text }) => text && <Line key={name} name={name}><p className="whitespace-pre-line">{text}</p></Line>)}</>
}

/** Links and audits cannot get the question back once it is removed. */
function Usage({ usage }: { usage: { links: number; audits: number } | undefined }) {
  if (!usage || usage.links + usage.audits === 0) return <p className="text-xs text-slate-500">No links, not used in an audit.</p>
  return (
    <p className="text-xs text-rose-700">
      {counted(usage.links, 'link')}, used in {counted(usage.audits, 'audit')}. {usage.links > 0 ? 'Its links are deleted for good when it is removed. ' : ''}Running audits keep their own copy.
    </p>
  )
}
