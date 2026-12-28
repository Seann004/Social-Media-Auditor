import { useState } from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { shownDate } from '../format'
import { firstFilter, inFilter, price, reviewRows, undoWarning, withoutQuestion, type ReviewFilter } from '../review'
import type { ChecklistDraft, ChecklistUpdateJob } from '../types'
import ChangesWithoutQuestion, { More } from './ChangesWithoutQuestion'
import ConfirmDialog from './ConfirmDialog'
import ReviewCard, { type ReviewActions } from './ReviewCard'
import ReviewFilters from './ReviewFilters'
import { CARD } from './styles'

const SHOWN_AT_ONCE = 50

interface UpdateReviewProps extends ReviewActions {
  guidelineId: string
  job: ChecklistUpdateJob
  draft: ChecklistDraft
  onAdd: () => void
}

/** What an AI update did to the checklist, question by question, with the reasons. Nothing reaches the library before it is saved. */
export default function UpdateReview({ guidelineId, job, draft, onAdd, ...actions }: UpdateReviewProps) {
  const result = job.result ?? { questions: [], outcomes: [] }
  const rows = reviewRows(result.questions, draft)
  const [filter, setFilter] = useState<ReviewFilter>(() => firstFilter(rows))
  const [limit, setLimit] = useState(SHOWN_AT_ONCE)
  const [asking, setAsking] = useState<{ itemId: string; text: string } | null>(null)
  const shown = inFilter(rows, filter)
  const textOf = (itemId: string) => rows.find((r) => r.question.itemId === itemId)?.question.itemDescription
  function undo(itemId: string) {
    const text = undoWarning(rows, itemId)
    if (text) setAsking({ itemId, text })
    else actions.onUndo(itemId)
  }
  const facts = [
    job.from ? `From version ${job.from.versionNo} to version ${job.to.versionNo}` : `Made from version ${job.to.versionNo}`,
    shownDate(job.finishedAt ?? job.startedAt), price(job.costUsd),
  ].filter(Boolean)

  return (
    <div className="space-y-5">
      <section aria-labelledby="review-title" className={CARD}>
        <div className="px-5 md:px-6 py-4 border-b border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="review-title" className="text-base font-semibold text-slate-900">{job.kind === 'create' ? 'Review the new checklist' : 'Review the AI update'}</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{facts.join(' · ')}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={onAdd} disabled={actions.busy}><PlusIcon size={14} aria-hidden />Add question</Button>
          </div>
          <ReviewFilters rows={rows} shown={filter} onShow={(next) => { setFilter(next); setLimit(SHOWN_AT_ONCE) }} />
        </div>
        {shown.length === 0
          ? <p className="text-sm text-slate-500 px-5 md:px-6 py-8 text-center">No question here.</p>
          : <ul aria-label="Questions" className="divide-y divide-slate-100">{shown.slice(0, limit).map((row) => <ReviewCard key={row.question.itemId} guidelineId={guidelineId} job={job} row={row} {...actions} onUndo={undo} />)}</ul>}
        <More left={shown.length - limit} onMore={() => setLimit(limit + SHOWN_AT_ONCE)} />
      </section>
      <ChangesWithoutQuestion guidelineId={guidelineId} job={job} outcomes={withoutQuestion(result)} textOf={textOf} />
      {asking && (
        <ConfirmDialog title="Undo this change?" action="Undo the change" onClose={() => setAsking(null)} onConfirm={async () => actions.onUndo(asking.itemId)}>
          <p>{asking.text}</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
