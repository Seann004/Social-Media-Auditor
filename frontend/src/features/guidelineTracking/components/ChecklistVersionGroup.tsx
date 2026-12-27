import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CaretDownIcon, EyeIcon, FileXlsIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { buttonClasses } from '../../../components/ui/Button'
import { questionChanges, shownTime } from '../format'
import { checklistPath } from '../paths'
import type { ChecklistVersionList, ChecklistVersionSummary } from '../types'
import { BADGE, FOCUS, ICON_BUTTON } from './styles'

/** What a checklist version row can do. Edit is left out for readers. */
export interface ChecklistRowActions {
  guidelineId: string
  isAdmin: boolean
  /** The id of the version being downloaded or started from, while it is. */
  busyId: string | null
  onView: (version: ChecklistVersionSummary) => void
  onEdit: (version: ChecklistVersionSummary) => void
  onDownload: (version: ChecklistVersionSummary) => void
}

interface ChecklistVersionGroupProps extends ChecklistRowActions {
  /** Read by screen readers as the list's name. */
  label: string
  /** Newest first. */
  versions: readonly ChecklistVersionSummary[]
  currentId: string | null
  draft: ChecklistVersionList['draft']
  /** A toggle opens and closes the list; without one it is always shown. */
  collapsible: boolean
  startOpen: boolean
}

/** The checklist versions made from one PDF version, and the unsaved draft when it is made from it. */
export default function ChecklistVersionGroup({ label, versions, currentId, draft, collapsible, startOpen, ...actions }: ChecklistVersionGroupProps) {
  const [open, setOpen] = useState(startOpen)
  const shownDraft = actions.isAdmin ? draft : null
  if (versions.length === 0 && !shownDraft) return null
  const shown = !collapsible || open

  return (
    <div className="mt-3">
      {collapsible && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
          className={`inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 rounded-md ${FOCUS}`}>
          <CaretDownIcon size={13} weight="bold" aria-hidden className={`transition-transform ${open ? '' : '-rotate-90'}`} />
          Checklist versions ({versions.length})
        </button>
      )}
      {shown && (
        <ol aria-label={label} className="mt-2 rounded-lg border border-slate-200 bg-slate-50/60 divide-y divide-slate-200">
          {shownDraft && (
            <li aria-label="Unsaved draft" className="px-3 sm:px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-amber-800">Draft <span className="font-normal">· {questionChanges(shownDraft.changes)} (unsaved)</span></p>
              </div>
              <Link to={checklistPath(actions.guidelineId)} className={buttonClasses('secondary', 'xs')}>Continue editing</Link>
            </li>
          )}
          {versions.map((version) => <ChecklistRow key={version.id} version={version} isCurrent={version.id === currentId} {...actions} />)}
        </ol>
      )}
    </div>
  )
}

function ChecklistRow({ version, isCurrent, isAdmin, busyId, onView, onEdit, onDownload }: ChecklistRowActions & { version: ChecklistVersionSummary; isCurrent: boolean }) {
  const name = `v${version.number}`
  return (
    <li aria-label={`Checklist ${name}`} className="px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-slate-900 tabular-nums">{name}</p>
          {isCurrent && <span className={`${BADGE} bg-blue-50 text-blue-700 ring-blue-200`}>Current</span>}
          {version.restoredFrom && <span className={`${BADGE} bg-white text-slate-600 ring-slate-200`}>Restores v{version.restoredFrom}</span>}
        </div>
        <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
          {version.changes ? questionChanges(version.changes) : 'The first version'} · {version.itemCount} {version.itemCount === 1 ? 'question' : 'questions'}
        </p>
        <p className="text-2xs text-slate-500 mt-0.5 tabular-nums">Saved {shownTime(version.createdAt)}{version.createdBy ? ` by ${version.createdBy}` : ''}</p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button type="button" onClick={() => onView(version)} aria-label={`View ${name}`} title="View its questions" className={ICON_BUTTON}>
          <EyeIcon size={16} />
        </button>
        {isAdmin && (
          <button type="button" onClick={() => onEdit(version)} disabled={busyId !== null} aria-label={`Edit from ${name}`} title="Edit from this version" className={ICON_BUTTON}>
            <PencilSimpleIcon size={16} />
          </button>
        )}
        <button type="button" onClick={() => onDownload(version)} disabled={busyId !== null} aria-label={`Download ${name} as Excel`} title="Download as Excel" className={ICON_BUTTON}>
          <FileXlsIcon size={16} />
        </button>
      </div>
    </li>
  )
}
