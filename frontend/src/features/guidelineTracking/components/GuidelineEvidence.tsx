import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import { Link } from 'react-router-dom'
import { textKey } from '../changeLine'
import { comparePath } from '../paths'
import type { ChecklistUpdateJob, EvidenceChange } from '../types'
import { Parts } from './ChangeText'
import { FOCUS } from './styles'

function pages({ pageBefore, pageAfter }: EvidenceChange): string {
  if (pageBefore === null || pageAfter === null || pageBefore === pageAfter) return `page ${pageAfter ?? pageBefore}`
  return `page ${pageBefore} → page ${pageAfter}`
}

interface GuidelineEvidenceProps {
  guidelineId: string
  job: Pick<ChecklistUpdateJob, 'from' | 'to'>
  change: EvidenceChange
}

/** One change of the guideline: the old text in red, the new one in green, and the way to it on the Compare page. */
export default function GuidelineEvidence({ guidelineId, job: { from, to }, change }: GuidelineEvidenceProps) {
  const { before, after, pageBefore, pageAfter } = change
  const parts = [...(before ? [{ op: 'removed' as const, text: before }] : []), ...(after ? [{ op: 'added' as const, text: after }] : [])]
  return (
    <div className="border-l-2 border-slate-200 pl-3 text-sm text-slate-700 break-words">
      <p><Parts parts={parts} /></p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-500">
        {(pageBefore !== null || pageAfter !== null) && <span className="tabular-nums">{pages(change)}</span>}
        {from?.id && to.id && (
          <Link to={comparePath(guidelineId, from.id, to.id, { change: textKey(before, after), page: pageAfter })} target="_blank"
            className={`inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-700 rounded-sm ${FOCUS}`}>
            Show in the guideline<ArrowSquareOutIcon size={12} aria-label="opens in a new tab" />
          </Link>
        )}
      </p>
    </div>
  )
}
