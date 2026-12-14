import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowsClockwiseIcon, ArrowSquareOutIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { checkTone, FREQUENCY_LABEL, shownTime, versionTitle } from '../format'
import { updatesPath, versionsPath } from '../paths'
import type { GuidelineOverview, KnownSource } from '../types'
import { BADGE, FOCUS } from './styles'

interface WebsiteRowProps {
  guideline: { id: string; name: string }
  /** Undefined while nothing is saved or tracked for it. */
  overview: GuidelineOverview | undefined
  suggested: KnownSource | undefined
  /** Null for someone who can only look. */
  actions: { onCheck: () => void; onTrack: () => void; isChecking: boolean; disabled: boolean } | null
}

const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host : url)

function stateOf(overview: GuidelineOverview | undefined): { label: string; badge: string } {
  if (overview?.unreviewed) return checkTone('new_version')
  if (!overview?.tracked) return { label: 'Not tracked', badge: 'bg-slate-50 text-slate-600 ring-slate-200' }
  if (overview.lastStatus === 'failed') return checkTone('failed')
  return { label: overview.lastStatus ? 'Up to date' : 'Not checked yet', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' }
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-2xs text-slate-500">{name}</p>
      <div className="text-sm text-slate-800 break-words tabular-nums">{children}</div>
    </div>
  )
}

/** One guideline: where it is published, what is saved, and how the last check went. */
export default function WebsiteRow({ guideline, overview, suggested, actions }: WebsiteRowProps) {
  const { label, badge } = stateOf(overview)
  const latest = overview?.latestVersionNo ? versionTitle({ versionNo: overview.latestVersionNo, label: overview.latestLabel }) : null
  return (
    <li aria-label={guideline.name} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.25fr)_9.5rem] gap-x-6 gap-y-3 px-5 md:px-6 py-4">
      <div className="min-w-0 sm:col-span-2 lg:col-span-1">
        <p className="flex flex-wrap items-center gap-2">
          <Link to={versionsPath(guideline.id)} className={`text-sm font-semibold text-slate-900 hover:text-blue-700 break-words min-w-0 rounded-sm ${FOCUS}`}>{guideline.name}</Link>
          <span className={`${BADGE} ${badge}`}>{label}</span>
        </p>
        {overview?.url ? (
          <a href={overview.url} target="_blank" rel="noreferrer" title={overview.url} className={`inline-flex items-center gap-1 max-w-full text-xs text-blue-600 hover:text-blue-700 mt-1 rounded-sm ${FOCUS}`}>
            <span className="truncate">{hostOf(overview.url)}</span><ArrowSquareOutIcon size={12} className="shrink-0" aria-label="opens in a new tab" />
          </a>
        ) : suggested && <p className="text-xs text-slate-500 mt-1">{suggested.publisher} publishes it. The address is filled in for you.</p>}
        {overview?.lastStatus === 'failed' && <p className="text-xs text-rose-700 mt-1 break-words">{overview.lastDetail}</p>}
      </div>
      <Fact name="Latest version">
        {latest ?? <span className="text-slate-500">No version yet</span>}
        {overview && overview.pendingUpdates > 0 && (
          <Link to={updatesPath(guideline.id)} className={`block w-fit text-xs font-semibold text-blue-600 hover:text-blue-700 rounded-sm ${FOCUS}`}>
            {overview.pendingUpdates} checklist {overview.pendingUpdates === 1 ? 'update' : 'updates'}
          </Link>
        )}
      </Fact>
      <Fact name={overview?.frequency ? FREQUENCY_LABEL[overview.frequency] : 'Checks'}>
        {overview?.tracked
          ? <><span className="block text-xs text-slate-600">Last: {overview.lastCheckedAt ? shownTime(overview.lastCheckedAt) : 'not yet'}</span>
              {overview.nextCheckAt && <span className="block text-xs text-slate-600">Next: {shownTime(overview.nextCheckAt)}</span>}</>
          : <span className="text-slate-500">None</span>}
      </Fact>
      {actions && (
        <div className="flex items-start lg:justify-end sm:col-span-2 lg:col-span-1">
          {overview?.tracked ? (
            <Button variant="secondary" size="xs" onClick={actions.onCheck} disabled={actions.disabled} aria-label={`Check ${guideline.name} now`}>
              <ArrowsClockwiseIcon size={14} className={actions.isChecking ? 'animate-spin' : ''} aria-hidden />{actions.isChecking ? 'Checking…' : 'Check now'}
            </Button>
          ) : <Button size="xs" onClick={actions.onTrack} disabled={actions.disabled} aria-label={`Track ${guideline.name}`}>Track website</Button>}
        </div>
      )}
    </li>
  )
}
