import { useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { ChangeOutcome, ChecklistUpdateJob } from '../types'
import GuidelineEvidence from './GuidelineEvidence'
import { BADGE, CARD, FOCUS } from './styles'

const SHOWN_AT_ONCE = 50
const LABEL: Readonly<Record<ChangeOutcome['outcome'], string>> = {
  not_judged: 'Not judged', wording: 'Only the wording', not_a_rule: 'Not a requirement', covered: 'Covered already',
  changes_question: 'No question changed', new_requirement: 'No question written',
}

interface ChangesWithoutQuestionProps {
  guidelineId: string
  job: ChecklistUpdateJob
  outcomes: readonly ChangeOutcome[]
  /** The text of a question, by its id. */
  textOf: (itemId: string) => string | undefined
}

/** The guideline changes that led to no question, each with the reason, so that nothing is left out silently. */
export default function ChangesWithoutQuestion({ guidelineId, job, outcomes, textOf }: ChangesWithoutQuestionProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [limit, setLimit] = useState(SHOWN_AT_ONCE)
  if (outcomes.length === 0) return null
  const notJudged = outcomes.filter((o) => o.outcome === 'not_judged').length
  return (
    <section aria-label="Other guideline changes" className={CARD}>
      <div className="px-5 md:px-6 py-4">
        <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className={`inline-flex items-center gap-2 text-left text-sm font-semibold text-slate-900 hover:text-blue-700 rounded ${FOCUS}`}>
          <CaretRightIcon size={13} weight="bold" className={`shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden />
          {outcomes.length} guideline {outcomes.length === 1 ? 'change' : 'changes'} without a question
        </button>
        {notJudged > 0 && <p className="text-xs text-amber-800 mt-1">{notJudged} of them {notJudged === 1 ? 'was' : 'were'} not judged. Look at {notJudged === 1 ? 'it' : 'them'} yourself.</p>}
      </div>
      {isOpen && (
        <>
          <ul aria-label="Guideline changes without a question" className="border-t border-slate-100 divide-y divide-slate-100">
            {outcomes.slice(0, limit).map(({ change, outcome, reason, itemIds }) => (
              <li key={change.id} className="px-5 md:px-6 py-3.5 space-y-2">
                <p className="text-sm text-slate-700 break-words">
                  <span className={`${BADGE} mr-2 ${outcome === 'not_judged' ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'bg-slate-50 text-slate-600 ring-slate-200'}`}>{LABEL[outcome]}</span>
                  {reason}
                </p>
                {itemIds.map((id) => textOf(id) && <p key={id} className="text-xs text-slate-500 break-words">{outcome === 'covered' ? 'By the question' : 'About the question'}: {textOf(id)}</p>)}
                <GuidelineEvidence guidelineId={guidelineId} job={job} change={change} />
              </li>
            ))}
          </ul>
          <More left={outcomes.length - limit} onMore={() => setLimit(limit + SHOWN_AT_ONCE)} />
        </>
      )}
    </section>
  )
}

/** Shows the next part of a long list. */
export function More({ left, onMore }: { left: number; onMore: () => void }) {
  if (left <= 0) return null
  return <div className="px-5 md:px-6 py-3 border-t border-slate-100"><Button variant="secondary" size="xs" onClick={onMore}>Show {Math.min(left, SHOWN_AT_ONCE)} more</Button></div>
}
