import { useMemo, useState } from 'react'
import { ArrowLeftIcon as ArrowLeft } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { formatPercent } from '../../../lib/scoreColor'
import type { ResolutionInfo } from '../../../store/useStore'
import type { Guideline } from '../../../types'
import type { DecisionView } from '../../evidence/types'
import { hasResults, itemsOf, matching, NO_FILTERS, sectionsOf, type Project } from '../auditorItems'
import type { AuditorSummary, Picture } from '../types'
import ResultFilters from './ResultFilters'
import SectionAnswers from './SectionAnswers'

interface Props {
  project: Project
  auditor: AuditorSummary
  guidelines: readonly Guideline[]
  finalAnswerOf: (itemId: string) => ResolutionInfo | undefined
  decisionOf: (itemId: string) => DecisionView | undefined
  isSubmitted: (userId: string) => boolean
  nameOf: (userId: string) => string
  onBack: () => void
  onViewPicture: (picture: Picture) => void
}

function summaryOf(a: AuditorSummary): string {
  return [
    a.onProject ? `${a.done} of ${a.assigned} done` : 'No longer on this project',
    `${a.compliant} compliant`, `${a.partially} partly`, `${a.nonCompliant} non-compliant`, `${a.notApplicable} N/A`, `${a.flagged} flagged`,
    a.score === null ? 'no score yet' : `score ${formatPercent(a.score)}%`,
    ...(a.kappa === null ? [] : [`agreement ${a.kappa.toFixed(2)}`]),
  ].join(' · ')
}

/** Everything one auditor answered, by section. */
export default function AuditorDetail({ project, auditor, guidelines, finalAnswerOf, decisionOf, isSubmitted, nameOf, onBack, onViewPicture }: Props) {
  const [filters, setFilters] = useState(NO_FILTERS)
  /** The section the head auditor opened or closed. Null: the first one is open. */
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null)
  const isIn = hasResults(auditor)
  const all = useMemo(() => (isIn ? itemsOf(project, auditor.userId, auditor.onProject) : []), [project, auditor, isIn])
  const shown = useMemo(() => matching(all, filters), [all, filters])
  const sections = sectionsOf(shown)
  const isOpen = (key: string): boolean => (open === null ? key === sections[0]?.key : open.has(key))
  const toggle = (key: string): void => {
    const now = sections.map((s) => s.key).filter(isOpen)
    setOpen(new Set(isOpen(key) ? now.filter((k) => k !== key) : [...now, key]))
  }
  const own = guidelines.filter((g) => all.some(({ item }) => item.guidelineId === g.id))
  const change = (next: typeof filters): void => { setFilters(next); setOpen(null) }

  return (
    <div>
      <Button variant="ghost" size="xs" onClick={onBack} className="-ml-3 mb-3"><ArrowLeft size={12} /> All auditors</Button>
      <h3 className="text-base font-semibold text-slate-800">{auditor.name}</h3>
      <p className="mt-1 mb-4 text-sm text-slate-500 tabular-nums leading-relaxed">{isIn ? summaryOf(auditor) : `${auditor.done} of ${auditor.assigned} done`}</p>
      {isIn && <div className="mb-4"><ResultFilters filters={filters} guidelines={own} onChange={change} /></div>}
      {!isIn ? (
        <p className="py-10 px-6 text-center text-sm text-slate-500 bg-white border border-dashed border-slate-200 rounded-xl">{auditor.name} has not submitted for review yet. Their answers show here once they do.</p>
      ) : sections.length === 0 ? (
        <div className="py-10 px-6 text-center bg-white border border-dashed border-slate-200 rounded-xl">
          <p className="text-sm text-slate-500">{all.length === 0 ? 'Nothing is assigned to them yet.' : 'No items match these filters.'}</p>
          {all.length > 0 && <Button variant="secondary" size="sm" className="mt-3" onClick={() => change(NO_FILTERS)}>Show all items</Button>}
        </div>
      ) : own.filter((g) => sections.some((s) => s.guidelineId === g.id)).map((g) => (
        <div key={g.id} className="mb-5">
          <h4 className="mb-2 text-sm font-semibold text-slate-700">{g.name}</h4>
          <ul className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            {sections.filter((s) => s.guidelineId === g.id).map((s) => (
              <SectionAnswers key={s.key} projectId={project.projectId} userId={auditor.userId} section={s} isOpen={isOpen(s.key)} onToggle={() => toggle(s.key)}
                finalAnswerOf={finalAnswerOf} decisionOf={decisionOf} isSubmitted={isSubmitted} nameOf={nameOf} onViewPicture={onViewPicture} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
