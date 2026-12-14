import { checkTone, shownTime, versionTitle } from '../format'
import type { GuidelineCheck, GuidelineVersion } from '../types'
import { BADGE, CARD } from './styles'

interface Props {
  checks: readonly GuidelineCheck[]
  versions: readonly GuidelineVersion[]
}

/** What each visit to the website found, newest first. */
export default function CheckLog({ checks, versions }: Props) {
  /** The version a visit saved, by its number today. Gone once it is deleted. */
  const savedBy = (check: GuidelineCheck) =>
    check.status === 'first_version' || check.status === 'new_version' ? versions.find((v) => v.id === check.versionId) : undefined

  return (
    <section aria-labelledby="checks-title" className={CARD}>
      <h2 id="checks-title" className="text-base font-semibold text-slate-900 px-5 md:px-6 py-4 border-b border-slate-100">Website checks</h2>
      {checks.length === 0 ? (
        <p className="text-sm text-slate-500 px-5 md:px-6 py-6">The website has not been checked yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 max-h-[32rem] overflow-y-auto">
          {checks.map((check) => {
            const saved = savedBy(check)
            return (
              <li key={check.id} className="px-5 md:px-6 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`${BADGE} ${checkTone(check.status).badge}`}>{checkTone(check.status).label}</span>
                  <span className="text-2xs text-slate-500 tabular-nums">{shownTime(check.checkedAt)} · {check.trigger === 'schedule' ? 'Scheduled' : 'By an admin'}</span>
                </div>
                {check.detail && <p className="text-xs text-slate-600 mt-1.5 break-words">{check.detail}</p>}
                {saved && <p className="text-xs font-medium text-slate-700 mt-1 break-words">{versionTitle(saved)}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
