import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { waitingQuestions } from '../grouping'
import type { SendBackRow } from '../types'

interface Props {
  /** The open send-backs the viewer may read. */
  rows: readonly SendBackRow[]
  forHead: boolean
  onOpenTab: () => void
}

const questions = (n: number): string => `${n} ${n === 1 ? 'question' : 'questions'}`

/** Above the audit while questions sent back wait for a new answer; the Sent back tab lists them. */
export default function SentBackBanner({ rows, forHead, onOpenTab }: Props) {
  const count = waitingQuestions(rows)
  if (count === 0) return null
  return (
    <div className="bg-amber-50 border-b border-amber-200 px-6 md:px-8 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ArrowBendUpLeft size={16} weight="bold" className="text-amber-700 shrink-0" />
        <p className="text-sm font-semibold text-amber-900 mr-auto">
          {forHead ? `${questions(count)} sent back, waiting for the auditors` : `The head auditor sent back ${questions(count)}`}
        </p>
        <Button variant="secondary" size="xs" onClick={onOpenTab}>Open the Sent back tab</Button>
      </div>
      {!forHead && <p className="mt-1 text-xs text-amber-800">Read the note on each one, change your answer if needed, and submit again.</p>}
    </div>
  )
}
