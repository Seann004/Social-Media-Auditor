import { useId, useState } from 'react'
import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { SendBackRow } from '../types'

interface Props {
  /** The open send-backs the viewer may read. */
  rows: readonly SendBackRow[]
  forHead: boolean
  textOf: (itemId: string) => string
  onGoTo: (itemId: string) => void
}

const questions = (n: number): string => `${n} ${n === 1 ? 'question' : 'questions'}`

/** Above the audit while questions sent back wait for a new answer. */
export default function SentBackBanner({ rows, forHead, textOf, onGoTo }: Props) {
  const id = useId()
  const [showing, setShowing] = useState(false)
  const itemIds = [...new Set(rows.map((r) => r.itemId))]
  if (itemIds.length === 0) return null
  return (
    <div className="bg-amber-50 border-b border-amber-200 px-6 md:px-8 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ArrowBendUpLeft size={16} weight="bold" className="text-amber-700 shrink-0" />
        <p className="text-sm font-semibold text-amber-900 mr-auto">
          {forHead ? `${questions(itemIds.length)} sent back, waiting for the auditors` : `The head auditor sent back ${questions(itemIds.length)}`}
        </p>
        {!forHead && (
          <Button variant="secondary" size="xs" aria-expanded={showing} aria-controls={id} onClick={() => setShowing((v) => !v)}>
            {showing ? 'Hide them' : 'Show them'}
          </Button>
        )}
      </div>
      {!forHead && !showing && <p className="mt-1 text-xs text-amber-800">Read the note on each one, change your answer if needed, and submit again.</p>}
      {!forHead && showing && (
        <ul id={id} className="mt-2 divide-y divide-amber-200 border-t border-amber-200">
          {itemIds.map((itemId) => (
            <li key={itemId} className="py-2 flex items-start gap-3">
              <p className="flex-1 min-w-0 text-sm text-slate-700 break-words">{textOf(itemId)}</p>
              <Button variant="ghost" size="xs" className="shrink-0" onClick={() => onGoTo(itemId)}>Go to</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
