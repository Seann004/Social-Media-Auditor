import { LinkSimpleIcon as LinkSimple, SpinnerIcon as Spinner } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { AnswerSuggestion } from '../../../lib/db'
import { STATUS_LABELS } from '../answerButtons'

interface Props {
  earlier: AnswerSuggestion
  /** Any earlier answer is being saved or dismissed. */
  disabled: boolean
  /** This one is. */
  isSaving: boolean
  onUse: () => void
  onDismiss: () => void
}

function sourceLine(s: AnswerSuggestion): string {
  const day = new Date(s.answeredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  return [
    `${s.sourceGuideline}${s.sourceItemCode ? ` ${s.sourceItemCode}` : ''}`,
    day,
    ...(s.evidenceCount > 0 ? [`${s.evidenceCount} photo${s.evidenceCount > 1 ? 's' : ''}`] : []),
    ...(s.otherSources > 0 ? [`${s.otherSources} more audit${s.otherSources > 1 ? 's' : ''}`] : []),
  ].join(' · ')
}

/** How the same or a related requirement was answered in an earlier audit, to use or dismiss. */
export default function EarlierAnswerCard({ earlier: s, disabled, isSaving, onUse, onDismiss }: Props) {
  const isSame = s.relation === 'equivalent'
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-4 py-3 ${isSame ? 'border-blue-200 bg-blue-50/60' : 'border-slate-200 bg-slate-50'}`}>
      <LinkSimple size={14} weight="bold" className={`mt-0.5 shrink-0 ${isSame ? 'text-blue-600' : 'text-slate-400'}`} />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-slate-700">
          {isSame ? 'Same requirement' : 'Related requirement'} answered <strong>{STATUS_LABELS[s.suggestedStatus]}</strong> in "{s.sourceProjectTitle}"
        </p>
        <p className="mt-0.5 text-2xs text-slate-500">{sourceLine(s)}</p>
        {s.sourceItemText && <p className="mt-1.5 line-clamp-3 break-words text-xs text-slate-600">Earlier item: {s.sourceItemText}</p>}
        {s.findings && <p className="mt-1.5 line-clamp-2 break-words text-xs italic text-slate-600">"{s.findings}"</p>}
        {!isSame && <p className="mt-1.5 text-2xs text-slate-500">Only partly overlaps, so check it yourself before answering.</p>}
        {isSame && s.suggestedStatus === 'not_applicable' && (
          <p className="mt-1.5 text-2xs text-slate-500">N/A depends on each project's scope, so make sure it still applies here.</p>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {isSame && (
            <Button variant="primary" size="xs" disabled={disabled} onClick={onUse}>
              {isSaving && <Spinner size={12} className="animate-spin" />} Use answer
            </Button>
          )}
          <Button variant="ghost" size="xs" disabled={disabled} onClick={onDismiss}>Dismiss</Button>
        </div>
      </div>
    </div>
  )
}
