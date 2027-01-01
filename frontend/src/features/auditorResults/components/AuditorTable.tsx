import { CaretRightIcon as CaretRight } from '@phosphor-icons/react'
import { formatPercent, scoreColor } from '../../../lib/scoreColor'
import { reliabilityLabel } from '../../../lib/statusColors'
import { inProgress } from '../auditorItems'
import type { AuditorSummary } from '../types'

interface Props {
  auditors: readonly AuditorSummary[]
  onOpen: (userId: string) => void
  /** How many questions sent back to each auditor wait for their new answer. */
  sentBackOf?: (userId: string) => number
}

const SENT_BACK = 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'

const STATUS: Record<AuditorSummary['status'], { label: string; badge: string }> = {
  not_started: { label: 'Not started', badge: 'bg-slate-100 text-slate-600' },
  in_progress: { label: 'In progress', badge: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200' },
  submitted: { label: 'Submitted', badge: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
}

const HEAD = 'px-3 py-2.5 text-right text-xs font-semibold text-slate-500 whitespace-nowrap'
const CELL = 'px-3 py-3 text-right text-sm text-slate-700 tabular-nums whitespace-nowrap'
const LATER = <span className="text-slate-400" title="Counted once they submit">–</span>
/** Kept for wider screens: a phone shows these after opening the auditor. */
const WIDE = 'hidden lg:table-cell'
const NOTHING = <span className="text-slate-400">n/a</span>

function Row({ auditor: a, onOpen, sentBack }: { auditor: AuditorSummary; onOpen: () => void; sentBack: number }) {
  const isIn = !inProgress(a)
  const waiting = sentBack > 0 && a.status !== 'submitted'
  const count = (n: number) => (isIn ? n : <span className="text-slate-400">{n}</span>)
  return (
    <tr className="hover:bg-slate-50 transition-colors cursor-pointer" onClick={onOpen}>
      <th scope="row" className="px-4 md:px-6 py-3 text-left font-normal">
        <button type="button" onClick={(e) => { e.stopPropagation(); onOpen() }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:text-blue-800 text-left rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
          {a.name} <CaretRight size={11} weight="bold" className="shrink-0" />
        </button>
      </th>
      <td className={CELL}>{a.onProject ? `${a.done}/${a.assigned}` : a.done}</td>
      <td className={`${CELL} ${WIDE}`}>{count(a.compliant)}</td>
      <td className={`${CELL} ${WIDE}`}>{count(a.partially)}</td>
      <td className={`${CELL} ${WIDE}`}>{count(a.nonCompliant)}</td>
      <td className={`${CELL} ${WIDE}`}>{count(a.notApplicable)}</td>
      <td className={`${CELL} ${WIDE}`}>{count(a.flagged)}</td>
      <td className={CELL}>{!isIn ? LATER : a.score === null ? NOTHING : <span className={`font-semibold ${scoreColor(a.score).text}`}>{formatPercent(a.score)}%</span>}</td>
      <td className={`${CELL} hidden md:table-cell`} title={!isIn ? undefined : a.kappa === null ? 'No items shared with another auditor' : `${reliabilityLabel(a.kappa).label}, over ${a.sharedItems} shared ${a.sharedItems === 1 ? 'item' : 'items'}`}>
        {!isIn ? LATER : a.kappa === null ? NOTHING : a.kappa.toFixed(2)}
      </td>
      <td className="pl-3 pr-4 md:pr-6 py-3 text-right whitespace-nowrap">
        {a.onProject && (waiting
          ? <span className={`inline-block px-2 py-0.5 rounded-md text-2xs font-medium ${SENT_BACK}`}>Sent back: {sentBack} {sentBack === 1 ? 'question' : 'questions'}</span>
          : <span className={`inline-block px-2 py-0.5 rounded-md text-2xs font-medium ${STATUS[a.status].badge}`}>{STATUS[a.status].label}</span>)}
      </td>
    </tr>
  )
}

export default function AuditorTable({ auditors, onOpen, sentBackOf = () => 0 }: Props) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
      <table className="w-full">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            <th scope="col" className="px-4 md:px-6 py-2.5 text-left text-xs font-semibold text-slate-500">Auditor</th>
            <th scope="col" className={HEAD}>Done</th>
            <th scope="col" className={`${HEAD} ${WIDE}`}>Compliant</th>
            <th scope="col" className={`${HEAD} ${WIDE}`}>Partly</th>
            <th scope="col" className={`${HEAD} ${WIDE}`}>Non-compliant</th>
            <th scope="col" className={`${HEAD} ${WIDE}`}>N/A</th>
            <th scope="col" className={`${HEAD} ${WIDE}`}>Flagged</th>
            <th scope="col" className={HEAD}>Score</th>
            <th scope="col" className={`${HEAD} hidden md:table-cell`} title="Cohen's weighted κ with the other auditors, over the items they share">Agreement</th>
            <th scope="col" className={`${HEAD} pr-4 md:pr-6`}>Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {auditors.map((a) => <Row key={a.userId} auditor={a} onOpen={() => onOpen(a.userId)} sentBack={sentBackOf(a.userId)} />)}
        </tbody>
      </table>
    </div>
  )
}
