import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowsClockwiseIcon, ArrowSquareOutIcon } from '@phosphor-icons/react'
import Button, { buttonClasses } from '../../../components/ui/Button'
import { checkTone, FREQUENCY_LABEL, shownTime, versionTitle, WAIT_FOR_CHECK } from '../format'
import { uploadPath, versionsPath } from '../paths'
import type { Frequency, GuidelineOverview } from '../types'
import FrequencySelect from './FrequencySelect'
import { BADGE, FOCUS } from './styles'

interface WebsiteRowProps {
  guideline: { id: string; name: string }
  overview: GuidelineOverview | undefined
  /** Null for someone who can only look. */
  actions: { onCheck: () => void; onFrequency: (frequency: Frequency) => Promise<void>; isChecking: boolean; disabled: boolean } | null
}

const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host : url)

/** Null while the only news is a PDF that waits: that has its own label. */
function stateOf(overview: GuidelineOverview | undefined): { label: string; badge: string } | null {
  if (overview?.unreviewed) return checkTone('new_version')
  if (!overview?.tracked) return null
  if (overview.lastStatus === 'failed') return checkTone('failed')
  if (overview.waitingPdfs > 0) return null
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

/** One guideline: its website and how the last check went, or that it has none, and what is saved. */
export default function WebsiteRow({ guideline, overview, actions }: WebsiteRowProps) {
  const state = stateOf(overview)
  const latest = overview?.latestVersionNo ? versionTitle({ versionNo: overview.latestVersionNo, label: overview.latestLabel }) : null
  return (
    <li aria-label={guideline.name} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.25fr)_9.5rem] gap-x-6 gap-y-3 px-5 md:px-6 py-4">
      <div className="min-w-0 sm:col-span-2 lg:col-span-1">
        <p className="flex flex-wrap items-center gap-2">
          <Link to={versionsPath(guideline.id)} className={`text-sm font-semibold text-slate-900 hover:text-blue-700 break-words min-w-0 rounded-sm ${FOCUS}`}>{guideline.name}</Link>
          {state && <span className={`${BADGE} ${state.badge}`}>{state.label}</span>}
          {!overview?.tracked && <span className={`${BADGE} bg-slate-100 text-slate-600 ring-slate-200`}>Not checked automatically</span>}
          {overview !== undefined && overview.waitingPdfs > 0 && (
            <Link to={versionsPath(guideline.id)} className={`${BADGE} bg-amber-50 text-amber-700 ring-amber-200 hover:bg-amber-100 ${FOCUS}`}>
              {overview.waitingPdfs} {overview.waitingPdfs === 1 ? 'PDF' : 'PDFs'} to look at
            </Link>
          )}
        </p>
        {overview?.url && (
          <a href={overview.url} target="_blank" rel="noreferrer" title={overview.url} className={`inline-flex items-center gap-1 max-w-full text-xs text-blue-600 hover:text-blue-700 mt-1 rounded-sm ${FOCUS}`}>
            <span className="truncate">{hostOf(overview.url)}</span><ArrowSquareOutIcon size={12} className="shrink-0" aria-label="opens in a new tab" />
          </a>
        )}
        {overview?.lastStatus === 'failed' && <p className="text-xs text-rose-700 mt-1 break-words">{overview.lastDetail}</p>}
      </div>
      <Fact name="Latest version">
        {latest ?? <span className="text-slate-500">No version yet</span>}
      </Fact>
      <Fact name="Checks">
        {overview?.tracked
          ? <>{overview.frequency && (actions
                ? <FrequencySelect label={`How often ${guideline.name} is checked`} value={overview.frequency} disabledReason={actions.isChecking ? WAIT_FOR_CHECK : null} onChange={actions.onFrequency} />
                : <span className="block">{FREQUENCY_LABEL[overview.frequency]}</span>)}
              <span className="block text-xs text-slate-600 mt-1">Last: {overview.lastCheckedAt ? shownTime(overview.lastCheckedAt) : 'not yet'}</span>
              {overview.nextCheckAt && <span className="block text-xs text-slate-600">Next: {shownTime(overview.nextCheckAt)}</span>}</>
          : <span className="text-slate-500">None</span>}
      </Fact>
      {actions && (
        <div className="flex items-start lg:justify-end sm:col-span-2 lg:col-span-1">
          {!overview?.tracked && <Link to={uploadPath(guideline.id)} aria-label={`Upload new version of ${guideline.name}`} className={buttonClasses('secondary', 'xs')}>Upload new version</Link>}
          {overview?.tracked && <Button variant="secondary" size="xs" onClick={actions.onCheck} disabled={actions.disabled} aria-label={`Check ${guideline.name} now`}>
            <ArrowsClockwiseIcon size={14} className={actions.isChecking ? 'animate-spin' : ''} aria-hidden />{actions.isChecking ? 'Checking…' : 'Check now'}
          </Button>}
        </div>
      )}
    </li>
  )
}
