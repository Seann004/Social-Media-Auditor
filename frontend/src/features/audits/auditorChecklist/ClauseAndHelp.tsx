import { useId, useState } from 'react'
import { CaretDownIcon as CaretDown } from '@phosphor-icons/react'
import type { ChecklistItem } from '../../../types'
import SeverityBadge from '../components/SeverityBadge'
import { itemDetails } from '../itemDetails'

const HEADING = 'text-2xs font-semibold text-slate-400 uppercase tracking-widest'

/** The clause an item comes from and how serious it is, with its exact wording and the guidance one click away. */
export default function ClauseAndHelp({ item }: { item: ChecklistItem }) {
  const [isShown, setIsShown] = useState(false)
  const panelId = useId()
  const { clause, help } = itemDetails(item)
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="break-all text-2xs text-slate-500">{item.reference ? `Clause ${item.reference.replace(/^clause\s+/i, '')}` : 'No clause number'}</span>
        <SeverityBadge severity={item.severity} />
        <button
          type="button"
          aria-expanded={isShown}
          aria-controls={isShown ? panelId : undefined}
          onClick={() => setIsShown((v) => !v)}
          className="inline-flex items-center gap-1 rounded text-xs font-medium text-blue-600 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Clause and help
          <CaretDown size={11} weight="bold" aria-hidden="true" className={`transition-transform ${isShown ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {isShown && (
        <div id={panelId} className="mt-2 space-y-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <div>
            <p className={HEADING}>Clause wording</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{clause || 'The checklist has no clause wording for this item.'}</p>
          </div>
          <div>
            <p className={HEADING}>How to check it</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{help || 'The checklist has no guidance for this item.'}</p>
          </div>
        </div>
      )}
    </div>
  )
}
