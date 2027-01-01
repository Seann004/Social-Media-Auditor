import type { ItemFilter } from './itemList'
import { visibleFilters } from './itemList'

export const FILTER_LABEL: Readonly<Record<ItemFilter, string>> = {
  all: 'All',
  unanswered: 'Not answered',
  flagged: 'Flagged',
  earlier: 'From earlier audits',
  ai_flagged: 'Flagged by AI',
  ai_filled: 'Filled in by AI',
}

interface Props {
  chosen: ItemFilter
  counts: Record<ItemFilter, number>
  onChoose: (filter: ItemFilter) => void
}

/** One row above the list. All is the section the auditor is in; the others are the whole project's. */
export default function ChecklistFilters({ chosen, counts, onChoose }: Props) {
  return (
    <div role="group" aria-label="Show" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:px-1">
      {visibleFilters(counts, chosen).map((filter) => {
        const active = filter === chosen
        return (
          <button
            key={filter}
            type="button"
            aria-pressed={active}
            onClick={() => onChoose(filter)}
            className={[
              'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
              active ? 'bg-blue-600 text-white ring-blue-600' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50',
            ].join(' ')}
          >
            {FILTER_LABEL[filter]}
            {filter !== 'all' && <> <span className={`tabular-nums ${active ? 'text-blue-100' : 'text-slate-400'}`}>{counts[filter]}</span></>}
          </button>
        )
      })}
    </div>
  )
}
