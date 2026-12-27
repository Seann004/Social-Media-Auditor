import { FILTERS, inFilter, type ReviewFilter, type ReviewRow } from '../review'
import { FOCUS } from './styles'

interface ReviewFiltersProps {
  rows: readonly ReviewRow[]
  shown: ReviewFilter
  onShow: (filter: ReviewFilter) => void
}

/** Which questions of the review to look at, with how many there are of each. */
export default function ReviewFilters({ rows, shown, onShow }: ReviewFiltersProps) {
  return (
    <div role="group" aria-label="Which questions" className="flex flex-wrap gap-1.5">
      {FILTERS.filter(({ key }) => key !== 'not_judged' || inFilter(rows, key).length > 0).map(({ key, label }) => (
        <button key={key} type="button" aria-pressed={shown === key} onClick={() => onShow(key)}
          className={`px-3 py-1 text-xs font-semibold rounded-full border transition-colors ${FOCUS} ${shown === key ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
          {label} <span className="tabular-nums">{inFilter(rows, key).length}</span>
        </button>
      ))}
    </div>
  )
}
