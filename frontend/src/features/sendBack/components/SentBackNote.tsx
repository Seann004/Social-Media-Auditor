import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from '@phosphor-icons/react'
import { dayOf } from '../format'
import type { SendBackRow } from '../types'

interface Props {
  rows: readonly SendBackRow[]
  /** Names a saved answer the way the checklist does. */
  labelOf?: (status: string) => string
}

/** On a question that came back: every note the head auditor sent on it, newest first, with the answer it was sent about. */
export default function SentBackNote({ rows, labelOf }: Props) {
  if (rows.length === 0) return null
  const notes = [...rows].sort((a, b) => b.sentAt.localeCompare(a.sentAt))
  return (
    <ul className="mt-2 space-y-1.5">
      {notes.map((note) => (
        <li key={note.id} className={`flex items-start gap-2 rounded-lg px-3 py-2 ${note.answeredAt ? 'bg-slate-50 border border-slate-200' : 'bg-amber-50 border border-amber-200'}`}>
          <ArrowBendUpLeft size={14} weight="bold" className={`mt-0.5 shrink-0 ${note.answeredAt ? 'text-slate-400' : 'text-amber-700'}`} />
          <div className="min-w-0">
            <p className={`text-sm break-words ${note.answeredAt ? 'text-slate-600' : 'text-amber-900'}`}>
              <span className="font-semibold">Head auditor, {dayOf(note.sentAt)}:</span> <span>{note.note}</span>
            </p>
            <p className={`text-xs ${note.answeredAt ? 'text-slate-500' : 'text-amber-800'}`}>
              {note.answeredAt ? `Answered on ${dayOf(note.answeredAt)}` : 'Waiting for your new answer'}
            </p>
            {note.answerWhenSent && labelOf && (
              <p className="text-xs text-slate-600">{`Your answer then: ${labelOf(note.answerWhenSent)}`}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
