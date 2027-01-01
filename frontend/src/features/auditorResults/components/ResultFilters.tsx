import { useId } from 'react'
import { CHECKLIST_STATUS_COLOR } from '../../../lib/statusColors'
import type { ChecklistItemStatus, Guideline } from '../../../types'
import type { Filters } from '../auditorItems'

interface Props {
  filters: Filters
  /** Only those in which the auditor has items. */
  guidelines: readonly Guideline[]
  onChange: (filters: Filters) => void
}

const ANSWERS: { value: ChecklistItemStatus; label: string }[] = [
  ...(['compliant', 'partially', 'non_compliant', 'not_applicable', 'needs_review'] as const).map((value) => ({ value, label: CHECKLIST_STATUS_COLOR[value].label })),
  { value: 'not_started', label: 'Not answered yet' },
]
const SELECT = 'max-w-full text-sm text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'

export default function ResultFilters({ filters, guidelines, onChange }: Props) {
  const id = useId()
  return (
    <div className="flex flex-wrap gap-3">
      {guidelines.length > 1 && (
        <div className="min-w-0 max-w-full">
          <label htmlFor={`${id}-guideline`} className="block mb-1 text-xs font-medium text-slate-500">Guideline</label>
          <select id={`${id}-guideline`} className={SELECT} value={filters.guidelineId} onChange={(e) => onChange({ ...filters, guidelineId: e.target.value })}>
            <option value="">All guidelines</option>
            {guidelines.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-answer`} className="block mb-1 text-xs font-medium text-slate-500">Answer</label>
        <select id={`${id}-answer`} className={SELECT} value={filters.status} onChange={(e) => onChange({ ...filters, status: e.target.value as Filters['status'] })}>
          <option value="">All answers</option>
          {ANSWERS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
    </div>
  )
}
