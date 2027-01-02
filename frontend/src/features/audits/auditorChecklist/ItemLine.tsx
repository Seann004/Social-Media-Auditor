import {
  ArrowBendUpLeftIcon as ArrowBendUpLeft,
  CaretDownIcon as CaretDown,
  CheckCircleIcon as CheckCircle,
  CircleIcon as Circle,
  FlagIcon as Flag,
  RobotIcon as Robot,
  WarningCircleIcon as WarningCircle,
} from '@phosphor-icons/react'
import type { AnswerStatus } from '../../evidence/types'
import type { LineMark, ListEntry } from './itemList'
import { lineMark } from './itemList'

const ANSWER_LOOK: Readonly<Record<AnswerStatus, string>> = {
  compliant: 'bg-emerald-50 text-emerald-700',
  non_compliant: 'bg-rose-50 text-rose-700',
  partially: 'bg-amber-50 text-amber-700',
  not_applicable: 'bg-slate-100 text-slate-600',
}
const MARK_LOOK = { sent_back: 'bg-amber-100 text-amber-800', flagged: 'bg-amber-50 text-amber-700', suggestion: 'bg-blue-50 text-blue-700' } as const
const MARK_ICON = { sent_back: ArrowBendUpLeft, flagged: Flag, suggestion: Robot } as const
const MARK = 'inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium'

function Mark({ mark }: { mark: LineMark }) {
  if (mark.kind === 'answer') return <span className={`${MARK} ${ANSWER_LOOK[mark.status]}`}>{mark.label}</span>
  const Icon = MARK_ICON[mark.kind]
  return (
    <span className={`${MARK} ${MARK_LOOK[mark.kind]}`}>
      <Icon size={11} weight="fill" aria-hidden="true" /> {mark.label}
    </span>
  )
}

interface Props {
  entry: ListEntry
  /** Its place in the section, for an item without a code of its own. */
  position: number
  isOpen: boolean
  panelId: string
  /** Typed text that could not be saved waits in the item. */
  hasUnsavedText: boolean
  onToggle: () => void
}

/** One item as one line: whether it is done, the question, and its answer or what it needs. */
export default function ItemLine({ entry, position, isOpen, panelId, hasUnsavedText, onToggle }: Props) {
  const { item } = entry
  const mark = lineMark(entry)
  return (
    <h3>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={onToggle}
        className={[
          'flex w-full items-start gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-blue-600',
          isOpen ? 'focus-visible:outline-offset-2' : 'px-4 py-3 transition-colors hover:bg-slate-50 focus-visible:-outline-offset-2 sm:px-6',
        ].join(' ')}
      >
        {entry.isAnswered
          ? <CheckCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
          : <Circle size={18} className="mt-0.5 shrink-0 text-slate-300" aria-hidden="true" />}
        <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
          <span className={`min-w-0 flex-1 break-words text-sm leading-relaxed ${isOpen ? 'font-semibold text-slate-900' : 'line-clamp-2 text-slate-700'}`}>
            {/* An open item has its number above the question. */}
            {!(isOpen && item.itemCode) && <><span className="text-slate-400 tabular-nums">{item.itemCode || `${position}.`}</span>{' '}</>}
            <span>{item.itemName || item.text}</span>
          </span>
          {(mark || hasUnsavedText) && (
            <span className="flex flex-wrap items-center gap-1.5 sm:mt-0.5">
              {hasUnsavedText && (
                <span className={`${MARK} bg-rose-50 text-rose-700`}><WarningCircle size={11} weight="fill" aria-hidden="true" /> Not saved</span>
              )}
              {mark && <Mark mark={mark} />}
            </span>
          )}
        </span>
        <CaretDown size={14} weight="bold" className={`mt-1 shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
    </h3>
  )
}
