import { memo, useEffect, useRef } from 'react'
import type { ListItem } from '../changeKinds'
import { DIRECTION_STYLE, shortParts } from '../format'
import type { Change, ChangePart, Meaning } from '../types'
import { BADGE, FOCUS } from './styles'

interface ChangeListProps {
  /** Names the list for screen readers, such as "Rule changes". */
  label: string
  items: readonly ListItem[]
  selectedId: number | null
  onSelect: (changeId: number) => void
}

export default function ChangeList({ label, items, selectedId, onSelect }: ChangeListProps) {
  return (
    <ul aria-label={label} className="divide-y divide-slate-100">
      {items.map((item) => (item.kind === 'single'
        ? <ChangeCard key={item.change.id} change={item.change} isSelected={item.change.id === selectedId} onSelect={onSelect} />
        : <RepeatCard key={item.key} places={item.changes} pickedId={item.changes.some((c) => c.id === selectedId) ? selectedId : null} onSelect={onSelect} />))}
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

/** Why the change matters, and whether AI said so. */
function Reason({ meaning }: { meaning: Meaning }) {
  return (
    <span className="block text-2xs text-slate-600 mt-1.5 break-words">
      {meaning.reason}
      {meaning.by === 'ai' && <span className="ml-1.5 font-semibold text-slate-500" title="Judged by AI. Check it before you rely on it.">AI</span>}
    </span>
  )
}

const cardButton = (isOn: boolean): string =>
  `w-full text-left px-4 py-3 border-l-[3px] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${
    isOn ? 'border-blue-600 bg-blue-50' : 'border-transparent hover:bg-slate-50'
  }`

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

  const parts = isSelected ? change.parts : shortParts(change.parts)
  return (
    // A long comparison has hundreds of these: the browser lays out only those on screen.
    <li ref={card} className="[content-visibility:auto] [contain-intrinsic-size:auto_7rem]">
      <button type="button" onClick={() => onSelect(change.id)} aria-current={isSelected || undefined} className={cardButton(isSelected)}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1.5">
          {change.clause && <span className="text-2xs font-semibold text-slate-700">{change.clause}</span>}
          <span className="text-2xs text-slate-500 tabular-nums ml-auto">{pagesText(change)}</span>
        </span>
        <span className={`text-xs text-slate-700 break-words ${isSelected ? 'block' : 'line-clamp-6'}`}>
          <Parts parts={parts} />
        </span>
        {change.meaning && <Reason meaning={change.meaning} />}
      </button>
    </li>
  )
})

interface RepeatCardProps {
  /** The places of one edit, in page order. */
  places: readonly Change[]
  /** The picked change when it is one of these places. */
  pickedId: number | null
  onSelect: (changeId: number) => void
}

/** The same edit made in several places, such as a renamed term: one card, which opens on its places. */
const RepeatCard = memo(function RepeatCard({ places, pickedId, onSelect }: RepeatCardProps) {
  const isOpen = pickedId !== null
  const [first] = places
  const edit = first.parts.filter((part) => part.op !== 'same')
  // Each place keeps its own reason: the one picked, or the first while the card is closed.
  const { meaning } = places.find((place) => place.id === pickedId) ?? first
  return (
    <li className="[content-visibility:auto] [contain-intrinsic-size:auto_6rem]">
      <button type="button" onClick={() => onSelect(pickedId ?? first.id)} aria-expanded={isOpen} className={cardButton(isOpen)}>
        <span className="flex mb-1.5">
          <span className="text-2xs text-slate-500 tabular-nums ml-auto">{places.length} places</span>
        </span>
        <span className="text-xs text-slate-700 break-words line-clamp-6">
          <Parts parts={edit.length > 0 ? edit : shortParts(first.parts)} />
        </span>
        {meaning && <Reason meaning={meaning} />}
      </button>
      {isOpen && (
        <ul aria-label="Places" className="flex flex-wrap gap-1.5 px-4 pt-1 pb-3 bg-blue-50 border-l-[3px] border-blue-600">
          {places.map((place, i) => (
            <Place key={place.id} change={place} label={`Place ${i + 1} of ${places.length}: ${pagesText(place)}`} isPicked={place.id === pickedId} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  )
})

interface PlaceProps {
  change: Change
  label: string
  isPicked: boolean
  onSelect: (changeId: number) => void
}

function Place({ change, label, isPicked, onSelect }: PlaceProps) {
  const chip = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (isPicked) chip.current?.scrollIntoView({ block: 'nearest' })
  }, [isPicked])
  return (
    <li>
      <button
        ref={chip}
        type="button"
        onClick={() => onSelect(change.id)}
        aria-current={isPicked || undefined}
        aria-label={label}
        title={label}
        className={`px-2 py-1 rounded-md border bg-white text-2xs tabular-nums whitespace-nowrap transition-colors ${FOCUS} ${
          isPicked ? 'border-blue-600 font-semibold text-blue-700' : 'border-slate-200 text-slate-600 hover:border-slate-400'
        }`}
      >
        {pagesText(change)}
      </button>
    </li>
  )
}
