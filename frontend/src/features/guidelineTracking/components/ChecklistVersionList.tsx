import { ArrowCounterClockwiseIcon, FileXlsIcon } from '@phosphor-icons/react'
import { questionChanges, shownTime } from '../format'
import type { ChecklistVersionSummary } from '../types'
import { BADGE, ICON_BUTTON } from './styles'

interface ChecklistVersionListProps {
  /** Newest first. */
  versions: readonly ChecklistVersionSummary[]
  isAdmin: boolean
  busy: boolean
  downloading: string | null
  onDownload: (version: ChecklistVersionSummary) => void
  onRestore: (version: ChecklistVersionSummary) => void
}

function madeFrom({ basedOn }: ChecklistVersionSummary): string | null {
  if (!basedOn) return null
  const name = `Version ${basedOn.versionNo}${basedOn.label ? ` · ${basedOn.label}` : ''}`
  return `Made from ${name}${basedOn.deleted ? ' (PDF deleted)' : ''}`
}

export default function ChecklistVersionList({ versions, isAdmin, busy, downloading, onDownload, onRestore }: ChecklistVersionListProps) {
  return (
    <ol aria-label="Checklist versions" className="divide-y divide-slate-100">
      {versions.map((version, i) => {
        const from = madeFrom(version)
        return (
          <li key={version.id} aria-label={`Version ${version.number}`} className="px-5 md:px-6 py-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-slate-900 tabular-nums">v{version.number}</p>
                {i === 0 && <span className={`${BADGE} bg-blue-50 text-blue-700 ring-blue-200`}>Current</span>}
                {version.restoredFrom && <span className={`${BADGE} bg-slate-50 text-slate-600 ring-slate-200`}>Restores v{version.restoredFrom}</span>}
              </div>
              <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
                {version.changes ? questionChanges(version.changes) : 'The first version'} · {version.itemCount} {version.itemCount === 1 ? 'question' : 'questions'}
              </p>
              <p className="flex flex-wrap gap-x-1.5 text-2xs text-slate-500 mt-1 tabular-nums">
                <span>Saved {shownTime(version.createdAt)}{version.createdBy ? ` by ${version.createdBy}` : ''}</span>
                {from && <><span aria-hidden>·</span><span>{from}</span></>}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button type="button" onClick={() => onDownload(version)} disabled={downloading !== null} aria-label={`Download v${version.number} as Excel`} title="Download as Excel" className={ICON_BUTTON}>
                <FileXlsIcon size={16} />
              </button>
              {isAdmin && i > 0 && (
                <button type="button" onClick={() => onRestore(version)} disabled={busy} aria-label={`Restore v${version.number}`} title="Restore this version" className={ICON_BUTTON}>
                  <ArrowCounterClockwiseIcon size={16} />
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
