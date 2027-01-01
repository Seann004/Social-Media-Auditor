import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from '@phosphor-icons/react'
import { dayOf } from '../format'
import type { SendBackRow } from '../types'

/** On a question that came back: what the head auditor wants looked at again. */
export default function SentBackNote({ rows }: { rows: readonly SendBackRow[] }) {
  const latest = rows[rows.length - 1]
  if (!latest) return null
  return (
    <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
      <ArrowBendUpLeft size={14} weight="bold" className="mt-0.5 text-amber-700 shrink-0" />
      <p className="text-sm text-amber-900 break-words min-w-0">
        <span className="font-semibold">Head auditor, {dayOf(latest.sentAt)}:</span> <span>{latest.note}</span>
      </p>
    </div>
  )
}
