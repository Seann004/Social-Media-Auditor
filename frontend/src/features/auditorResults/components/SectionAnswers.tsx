import { useEffect, useState } from 'react'
import { CaretRightIcon as CaretRight } from '@phosphor-icons/react'
import { fetchEvidenceForItems, type ItemEvidence } from '../../../lib/db'
import type { ResolutionInfo } from '../../../store/useStore'
import type { DecisionView } from '../../evidence/types'
import type { Section } from '../auditorItems'
import type { Picture } from '../types'
import type { SendBackMarks } from './FinalAnswers'
import AnswerCard from './AnswerCard'

interface Props {
  projectId: string
  userId: string
  section: Section
  isOpen: boolean
  onToggle: () => void
  finalAnswerOf: (itemId: string) => ResolutionInfo | undefined
  decisionOf: (itemId: string) => DecisionView | undefined
  isSubmitted: (userId: string) => boolean
  nameOf: (userId: string) => string
  onViewPicture: (picture: Picture) => void
  /** This auditor hasn't submitted: their answers can still change. */
  inProgress?: boolean
  sendBack?: SendBackMarks
}

/** A section of an auditor's results. Its pictures are read when it is open. */
export default function SectionAnswers({ projectId, userId, section, isOpen, onToggle, finalAnswerOf, decisionOf, isSubmitted, nameOf, onViewPicture, inProgress = false, sendBack }: Props) {
  const [evidence, setEvidence] = useState<ItemEvidence[]>([])
  const [hasFailed, setHasFailed] = useState(false)
  const itemKey = section.items.map(({ item }) => item.id).join()

  useEffect(() => {
    if (!isOpen) return
    let isStale = false
    setHasFailed(false)
    fetchEvidenceForItems(projectId, itemKey.split(','))
      .then((rows) => { if (!isStale) setEvidence(rows) })
      .catch(() => { if (!isStale) setHasFailed(true) })
    return () => { isStale = true }
  }, [projectId, itemKey, isOpen])

  const picturesOf = (itemId: string): Picture[] => evidence.filter((row) => row.itemId === itemId && row.userId === userId).flatMap((row) => row.images)
  return (
    <li>
      <button type="button" onClick={onToggle} aria-expanded={isOpen}
        className="w-full flex items-center gap-2 px-4 md:px-6 py-3 text-left hover:bg-slate-50 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
        <CaretRight size={12} weight="bold" className={`shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
        <span className="flex-1 min-w-0 text-sm font-semibold text-slate-800">{section.name}</span>
        <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">{section.items.filter((e) => e.mine).length} of {section.items.length} answered</span>
      </button>
      {isOpen && (
        <div className="border-t border-slate-100 divide-y divide-slate-100">
          {hasFailed && <p role="alert" className="px-4 md:px-6 py-2.5 text-xs text-rose-700 bg-rose-50">The pictures of this section couldn't be loaded.</p>}
          {section.items.map((entry) => (
            <AnswerCard key={entry.item.id} entry={entry} pictures={picturesOf(entry.item.id)} finalAnswer={finalAnswerOf(entry.item.id)}
              decision={decisionOf(entry.item.id)} isSubmitted={isSubmitted} nameOf={nameOf} onViewPicture={onViewPicture}
              inProgress={inProgress} sendBack={sendBack} />
          ))}
        </div>
      )}
    </li>
  )
}
