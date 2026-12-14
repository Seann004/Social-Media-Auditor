import { Link } from 'react-router-dom'
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react'
import { versionsPath } from '../paths'
import type { GuidelineOverview } from '../types'
import { BADGE, FOCUS } from './styles'

interface VersionsLinkProps {
  guideline: { id: string; name: string }
  overview: GuidelineOverview | undefined
}

const updatesText = (count: number) => ({ long: `${count} ${count === 1 ? 'update' : 'updates'}`, short: String(count) })

/** Opens a guideline's version history from the library. */
export default function VersionsLink({ guideline, overview }: VersionsLinkProps) {
  const news = overview?.unreviewed ? { long: 'New version', short: 'New' } : overview?.pendingUpdates ? updatesText(overview.pendingUpdates) : null
  return (
    <Link
      to={versionsPath(guideline.id)}
      aria-label={`Versions of ${guideline.name}${news ? `: ${news.long}` : ''}`}
      title="Version history and website tracking"
      className={`inline-flex items-center gap-1.5 px-2 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors ${FOCUS}`}
    >
      <ClockCounterClockwiseIcon size={16} aria-hidden />
      <span className="hidden xl:inline">Versions</span>
      {overview && overview.versionCount > 0 && !news && (
        <span className="hidden xl:inline text-2xs text-slate-500 tabular-nums">{overview.versionCount}</span>
      )}
      {news && (
        <span className={`${BADGE} bg-amber-50 text-amber-700 ring-amber-200`}>
          <span className="hidden xl:inline">{news.long}</span>
          <span className="xl:hidden">{news.short}</span>
        </span>
      )}
    </Link>
  )
}
