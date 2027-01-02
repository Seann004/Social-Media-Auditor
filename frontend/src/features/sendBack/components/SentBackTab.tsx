import { useState } from 'react'
import { ArrowBendUpLeftIcon as ArrowBendUpLeft, ArrowRightIcon as ArrowRight } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { dayOf } from '../format'
import { groupSentBack } from '../grouping'
import type { SendBackRow } from '../types'

interface Props {
  /** Every send-back the viewer may read: all of them for the head auditor, their own for an auditor. */
  rows: readonly SendBackRow[]
  forHead: boolean
  textOf: (itemId: string) => string
  sectionOf: (itemId: string) => string | null
  nameOf: (userId: string) => string
  /** The auditor's current saved answer to the question (its status); null if they have none. */
  answerOf: (itemId: string, userId: string) => string | null
  /** Names a saved answer the way the checklist does. */
  labelOf: (status: string) => string
  onGoTo: (itemId: string) => void
}

type Show = 'waiting' | 'all'

const chip = (active: boolean): string => [
  'px-3 py-1.5 rounded-full text-xs font-semibold ring-1 transition-colors',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
  active ? 'bg-slate-800 text-white ring-slate-800' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50',
].join(' ')

/** The answer the newest waiting note was sent about, if one was kept. */
function answerWhenLastSent(notes: readonly SendBackRow[], userId: string): string | null {
  const waiting = notes.filter((n) => n.userId === userId && !n.answeredAt)
  const newest = [...waiting].sort((a, b) => b.sentAt.localeCompare(a.sentAt))[0]
  return newest?.answerWhenSent ?? null
}

/** Every question the head auditor sent back in this audit, in one place, with every note on it. */
export default function SentBackTab({ rows, forHead, textOf, sectionOf, nameOf, answerOf, labelOf, onGoTo }: Props) {
  const groups = groupSentBack(rows)
  const waiting = groups.filter((g) => g.waiting)
  const [show, setShow] = useState<Show>(waiting.length > 0 ? 'waiting' : 'all')
  const shown = show === 'waiting' ? waiting : groups

  return (
    <div className="px-4 md:px-8 py-6 md:py-8 w-full max-w-4xl">
      <h2 className="text-base font-semibold text-slate-800 mb-1">Sent back</h2>
      <p className="text-sm text-slate-500 mb-5 max-w-2xl">
        {forHead
          ? 'Every question you sent back to an auditor, with each note and whether they have answered it again.'
          : 'Every question the head auditor sent back to you, with each note. Change your answer if needed, then submit again.'}
      </p>
      {groups.length === 0 ? (
        <p className="py-10 px-6 text-center text-sm text-slate-500 bg-white border border-dashed border-slate-200 rounded-xl">Nothing has been sent back in this audit.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-4">
            <button type="button" aria-pressed={show === 'waiting'} className={chip(show === 'waiting')} onClick={() => setShow('waiting')}>Waiting ({waiting.length})</button>
            <button type="button" aria-pressed={show === 'all'} className={chip(show === 'all')} onClick={() => setShow('all')}>All ({groups.length})</button>
          </div>
          {shown.length === 0 && (
            <p className="py-10 px-6 text-center text-sm text-slate-500 bg-white border border-dashed border-slate-200 rounded-xl">Every question sent back has been answered again.</p>
          )}
          <div className="space-y-3">
            {shown.map((group) => {
              const section = sectionOf(group.itemId)
              const people = [...new Set(group.notes.map((n) => n.userId))]
              return (
                <article key={group.itemId} className={`bg-white border rounded-xl px-4 md:px-6 py-4 ${group.waiting ? 'border-amber-200' : 'border-slate-200'}`}>
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                    <div className="flex-1 min-w-0">
                      {section && <p className="text-xs text-slate-500 mb-0.5">{section}</p>}
                      <p className="text-sm font-medium text-slate-800 leading-relaxed break-words">{textOf(group.itemId)}</p>
                    </div>
                    <Button variant="secondary" size="xs" className="shrink-0 self-start" onClick={() => onGoTo(group.itemId)}>
                      Go to the question <ArrowRight size={12} weight="bold" />
                    </Button>
                  </div>
                  <ul className="mt-3 space-y-2">
                    {group.notes.map((note) => (
                      <li key={note.id} className={`flex items-start gap-2 rounded-lg px-3 py-2 ${note.answeredAt ? 'bg-slate-50' : 'bg-amber-50 border border-amber-200'}`}>
                        <ArrowBendUpLeft size={14} weight="bold" className={`mt-0.5 shrink-0 ${note.answeredAt ? 'text-slate-400' : 'text-amber-700'}`} />
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm break-words ${note.answeredAt ? 'text-slate-600' : 'text-amber-900'}`}>
                            <span className="font-semibold">{forHead ? `To ${nameOf(note.userId)}, ${dayOf(note.sentAt)}:` : `${dayOf(note.sentAt)}:`}</span> {note.note}
                          </p>
                          <p className={`mt-0.5 text-xs ${note.answeredAt ? 'text-emerald-700' : 'text-amber-800'}`}>
                            {note.answeredAt ? `Answered again on ${dayOf(note.answeredAt)}` : 'Waiting for a new answer'}
                          </p>
                          {note.answerWhenSent && (
                            <p className="mt-0.5 text-xs text-slate-600">
                              {`${forHead ? `${nameOf(note.userId)}’s` : 'Your'} answer then: ${labelOf(note.answerWhenSent)}`}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                    {people.map((userId) => {
                      const now = answerOf(group.itemId, userId)
                      const then = answerWhenLastSent(group.notes, userId)
                      const changed = then !== null && now !== then
                      const label = now ? labelOf(now) : null
                      return (
                        <p key={userId} className="text-xs text-slate-600">
                          <span>{forHead ? `${nameOf(userId)}’s answer now: ${label ?? 'none yet'}` : label ? `Your answer now: ${label}` : 'No answer yet'}</span>
                          {changed && (
                            <span className="ml-2 inline-block rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700 ring-1 ring-blue-200">
                              {forHead ? 'Changed, not submitted yet' : 'Changed since it was sent back. Submit to send it.'}
                            </span>
                          )}
                        </p>
                      )
                    })}
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
