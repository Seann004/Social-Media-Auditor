import { LockSimpleIcon as LockSimple } from '@phosphor-icons/react'
import SeverityBadge from '../../audits/components/SeverityBadge'
import { pickNote, type PickItem } from '../appState'
import { betterSourceHint, type CheckSource } from '../kindHints'
import type { ItemKindView, ItemPlaceView } from '../types'
import EvidenceKindChip from './EvidenceKindChip'

interface Props {
  item: PickItem
  boxId: string
  checked: boolean
  /** As many as allowed are picked already. */
  full: boolean
  /** The id of the note that says how many may be picked. */
  capNoteId: string
  onToggle(id: string): void
  source?: CheckSource
  kind?: ItemKindView
  place?: ItemPlaceView
}

/** One item of the picker. An item that can't be picked stays in its place, greyed out, with the reason under it. */
export default function PickRow({ item, boxId, checked, full, capNoteId, onToggle, source, kind, place }: Props) {
  const { canPick, isLocked, note } = pickNote(place)
  // Where the item is sorted already, the older guess about its source has nothing to add.
  const guess = place ? undefined : kind
  const hint = note ?? (guess && source ? betterSourceHint(guess.kind, source) : null)
  const noteId = `${boxId}-note`
  const isCapped = full && !checked
  const describedBy = [note ? noteId : null, canPick && isCapped ? capNoteId : null].filter(Boolean).join(' ')
  return (
    <li className={`flex items-start gap-2.5 px-3 py-2 ${canPick ? '' : 'bg-slate-50'}`}>
      <input
        id={boxId}
        type="checkbox"
        checked={checked}
        disabled={!canPick || isCapped}
        aria-describedby={describedBy || undefined}
        onChange={() => onToggle(item.id)}
        className="mt-1 shrink-0 accent-blue-600"
      />
      {item.code ? <span className="mt-0.5 shrink-0 text-2xs font-semibold tabular-nums text-slate-500">{item.code}</span> : null}
      <div className="min-w-0 flex-1">
        <label htmlFor={boxId} className={`block text-xs ${canPick ? 'cursor-pointer text-slate-700' : 'cursor-not-allowed text-slate-500'}`}>
          {item.label}
        </label>
        {hint ? (
          <p id={noteId} className="mt-0.5 flex items-start gap-1 text-2xs text-slate-500">
            {isLocked ? <LockSimple size={12} weight="fill" className="mt-px shrink-0" aria-hidden="true" /> : null}
            <span>{hint}</span>
          </p>
        ) : null}
      </div>
      {guess ? (
        <span className="mt-0.5 shrink-0">
          <EvidenceKindChip kind={guess} />
        </span>
      ) : null}
      {item.severity ? (
        <span className="mt-0.5 shrink-0">
          <SeverityBadge severity={item.severity} />
        </span>
      ) : null}
    </li>
  )
}
