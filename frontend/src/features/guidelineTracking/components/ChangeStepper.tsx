import { CaretDownIcon, CaretUpIcon } from '@phosphor-icons/react'
import type { Change } from '../types'
import { ICON_BUTTON } from './styles'

interface ChangeStepperProps {
  /** In reading order. */
  changes: readonly Change[]
  selectedId: number | null
  onSelect: (changeId: number) => void
}

/** Steps through the changes one by one. */
export default function ChangeStepper({ changes, selectedId, onSelect }: ChangeStepperProps) {
  const at = changes.findIndex((c) => c.id === selectedId)
  return (
    <div className="flex items-center gap-1">
      <p data-testid="position" className="text-xs font-semibold text-slate-700 tabular-nums whitespace-nowrap mr-1">
        {at === -1 ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : `${at + 1} of ${changes.length}`}
      </p>
      <button type="button" aria-label="Previous change" title="Previous change" disabled={at <= 0} onClick={() => onSelect(changes[at - 1].id)} className={ICON_BUTTON}>
        <CaretUpIcon size={16} weight="bold" />
      </button>
      <button type="button" aria-label="Next change" title="Next change" disabled={at >= changes.length - 1} onClick={() => onSelect(changes[at + 1].id)} className={ICON_BUTTON}>
        <CaretDownIcon size={16} weight="bold" />
      </button>
    </div>
  )
}
