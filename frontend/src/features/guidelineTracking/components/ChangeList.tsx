import { memo, useEffect, useRef } from 'react'
import { CHANGE_STYLE, DIRECTION_STYLE, shortParts } from '../format'
import type { Change, ChangePart, Meaning } from '../types'
import { BADGE } from './styles'

interface ChangeListProps {
  changes: readonly Change[]
  selectedId: number | null
  onSelect: (changeId: number) => void
}

export default function ChangeList({ changes, selectedId, onSelect }: ChangeListProps) {
  return (
    <ul aria-label="Changes" className="divide-y divide-slate-100">
      {changes.map((change) => <ChangeCard key={change.id} change={change} isSelected={change.id === selectedId} onSelect={onSelect} />)}
    </ul>
  )
}

function pagesText({ before, after }: Change): string {
  if (before && after) return before.page === after.page ? `Page ${before.page}` : `Page ${before.page} → ${after.page}`
  return before ? `Page ${before.page}, older` : `Page ${after?.page}, newer`
}

export function Parts({ parts }: { parts: readonly ChangePart[] }) {
  return <>{parts.map((part, i) => <span key={i}>{i > 0 && ' '}<Part part={part} /></span>)}</>
}

export function DirectionBadge({ direction }: Pick<Meaning, 'direction'>) {
  return <span className={`${BADGE} ${DIRECTION_STYLE[direction].badge}`}>{DIRECTION_STYLE[direction].label}</span>
}

function Part({ part }: { part: ChangePart }) {
  if (part.op === 'removed') return <del className="bg-rose-100 text-rose-800 rounded-sm px-0.5">{part.text}</del>
  if (part.op === 'added') return <ins className="bg-emerald-100 text-emerald-800 rounded-sm px-0.5 no-underline">{part.text}</ins>
  return <span>{part.text}</span>
}

interface ChangeCardProps {
  change: Change
  isSelected: boolean
  onSelect: (changeId: number) => void
}

const ChangeCard = memo(function ChangeCard({ change, isSelected, onSelect }: ChangeCardProps) {
  const card = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (isSelected) card.current?.scrollIntoView({ block: 'nearest' })
  }, [isSelected])

  const { label, badge } = CHANGE_STYLE[change.type]
  const parts = isSelected ? change.parts : shortParts(change.parts)
  return (
    // A long comparison has hundreds of these: the browser lays out only those on screen.
    <li ref={card} className="[content-visibility:auto] [contain-intrinsic-size:auto_7rem]">
      <button
        type="button"
        onClick={() => onSelect(change.id)}
        aria-current={isSelected || undefined}
        className={`w-full text-left px-4 py-3 border-l-[3px] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${
          isSelected ? 'border-blue-600 bg-blue-50' : 'border-transparent hover:bg-slate-50'
        }`}
      >
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1.5">
          <span className={`${BADGE} ${badge}`}>{label}</span>
          {change.meaning && <DirectionBadge direction={change.meaning.direction} />}
          {change.clause && <span className="text-2xs font-semibold text-slate-700">{change.clause}</span>}
          <span className="text-2xs text-slate-500 tabular-nums ml-auto">{pagesText(change)}</span>
        </span>
        <span className={`text-xs text-slate-700 break-words ${isSelected ? 'block' : 'line-clamp-6'}`}>
          <Parts parts={parts} />
        </span>
        {change.meaning && (
          <span className="block text-2xs text-slate-600 mt-1.5 break-words">
            {change.meaning.reason}
            {change.meaning.by === 'ai' && <span className="ml-1.5 font-semibold text-slate-500" title="Judged by AI. Check it before you rely on it.">AI</span>}
          </span>
        )}
      </button>
    </li>
  )
})
