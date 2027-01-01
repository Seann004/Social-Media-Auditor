import { CHECKLIST_STATUS_COLOR } from '../../../lib/statusColors'
import type { ResolutionInfo } from '../../../store/useStore'
import StatusBadge from '../../audits/components/StatusBadge'
import ProvenanceBadge from '../../evidence/components/ProvenanceBadge'
import type { DecisionView } from '../../evidence/types'
import type { AuditorItem } from '../auditorItems'
import type { Picture } from '../types'

interface Props {
  entry: AuditorItem
  pictures: readonly Picture[]
  finalAnswer: ResolutionInfo | undefined
  /** What was decided on the AI's suggestion, by anyone. */
  decision: DecisionView | undefined
  isSubmitted: (userId: string) => boolean
  nameOf: (userId: string) => string
  onViewPicture: (picture: Picture) => void
}

function Text({ label, children }: { label: string; children: string | undefined }) {
  if (!children?.trim()) return null
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-0.5 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words max-w-[75ch]">{children}</p>
    </div>
  )
}

/** One item as the auditor answered it. Read-only. */
export default function AnswerCard({ entry: { item, mine, others }, pictures, finalAnswer, decision, isSubmitted, nameOf, onViewPicture }: Props) {
  const shownOthers = others.filter((r) => isSubmitted(r.auditorId))
  return (
    <article aria-label={item.itemCode ?? item.text} className="px-4 md:px-6 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="flex-1 min-w-[12rem] text-sm text-slate-700 leading-relaxed">
          {item.itemCode && <span className="font-mono text-xs text-slate-400 mr-2">{item.itemCode}</span>}{item.text}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {mine?.notCounted && <span className="text-2xs text-slate-500">No longer counts</span>}
          {mine && decision?.userId === mine.auditorId && <ProvenanceBadge decision={decision} currentStatus={mine.status} />}
          {mine ? <StatusBadge type="checklist" status={mine.status} /> : <span className="text-xs text-slate-400">Not answered yet</span>}
        </div>
      </div>
      <Text label="Findings">{mine?.findings}</Text>
      <Text label="Notes">{mine?.notes}</Text>
      {pictures.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {pictures.map((picture) => (
            <button key={picture.url} type="button" onClick={() => onViewPicture(picture)} title={picture.name} aria-label={`View ${picture.name} full size`}
              className="w-20 h-20 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
              <img src={picture.url} alt="" className="w-full h-full object-cover object-top" />
            </button>
          ))}
        </div>
      )}
      {(shownOthers.length > 0 || finalAnswer) && (
        <div className="mt-3 flex flex-col gap-1 text-xs text-slate-500">
          {shownOthers.map((r) => <p key={r.auditorId}>{nameOf(r.auditorId)}: {CHECKLIST_STATUS_COLOR[r.status].label}</p>)}
          {finalAnswer && (
            <p className="text-violet-700">
              Final answer: {CHECKLIST_STATUS_COLOR[finalAnswer.status].label}{finalAnswer.notes ? `. ${finalAnswer.notes}` : ''}{finalAnswer.lookAgain ? ' (look again: an answer changed)' : ''}
            </p>
          )}
        </div>
      )}
    </article>
  )
}
