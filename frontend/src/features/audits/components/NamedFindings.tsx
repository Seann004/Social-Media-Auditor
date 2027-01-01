import type { AuditResponse } from '../../../types'

interface Props {
  answers: readonly AuditResponse[]
  nameOf: (auditorId: string) => string
}

/** What each auditor found on an item that more than one of them did. Read-only. */
export default function NamedFindings({ answers, nameOf }: Props) {
  const found = answers.filter((a) => a.findings?.trim())
  return (
    <div className="mt-5">
      <p className="mb-1 text-2xs font-semibold text-slate-400 uppercase tracking-widest">Findings</p>
      {found.length === 0 ? <p className="text-sm text-slate-400">No findings recorded.</p> : (
        <ul aria-label="Findings" className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200">
          {found.map((a) => (
            <li key={a.auditorId} className="px-4 py-3">
              <p className="text-xs font-medium text-slate-500">{a.filledByAi ? 'Filled in by AI' : nameOf(a.auditorId)}</p>
              <p className="mt-0.5 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words">{a.findings}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
