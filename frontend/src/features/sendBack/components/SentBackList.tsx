import { useId } from 'react'
import { dayOf } from '../format'
import type { SendBackRow } from '../types'

interface Props {
  rows: readonly SendBackRow[]
  textOf: (itemId: string) => string
  nameOf: (userId: string) => string
}

/** Every question the head auditor sent back, newest round first, and whether its auditor answered it again. */
export default function SentBackList({ rows, textOf, nameOf }: Props) {
  const id = useId()
  if (rows.length === 0) return null
  const itemIds = [...new Set([...rows].reverse().map((r) => r.itemId))]
  return (
    <section aria-labelledby={id} className="mb-8">
      <h3 id={id} className="mb-2 text-sm font-semibold text-slate-700">Sent back ({rows.length})</h3>
      <ul className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
        {itemIds.map((itemId) => (
          <li key={itemId} className="px-4 md:px-6 py-4">
            <p className="text-sm text-slate-700 leading-relaxed">{textOf(itemId)}</p>
            <ul className="mt-2 space-y-1.5">
              {rows.filter((r) => r.itemId === itemId).map((r) => (
                <li key={r.id} className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-x-4 gap-y-0.5">
                  <p className="text-sm text-amber-800 break-words max-w-[75ch]">To {nameOf(r.userId)} on {dayOf(r.sentAt)}: {r.note}</p>
                  <p className={`shrink-0 text-xs ${r.answeredAt ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {r.answeredAt ? `Answered again on ${dayOf(r.answeredAt)}` : 'Waiting for their new answer'}
                  </p>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}
