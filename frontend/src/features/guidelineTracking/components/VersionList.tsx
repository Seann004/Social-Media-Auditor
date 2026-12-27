import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArchiveIcon, EyeIcon, GitDiffIcon, GlobeIcon, PencilSimpleIcon, TrashIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import { buttonClasses } from '../../../components/ui/Button'
import { changeSummary, fileSize, originText, shownTime, versionTitle } from '../format'
import { comparePath } from '../paths'
import type { ChecklistVersionList, GuidelineVersion } from '../types'
import ChecklistVersionGroup, { type ChecklistRowActions } from './ChecklistVersionGroup'
import { BADGE, ICON_BUTTON } from './styles'

/** The checklist versions, shown under the PDF version each is made from. */
export interface ChecklistUnderPdfs extends Omit<ChecklistRowActions, 'guidelineId'> {
  list: ChecklistVersionList
}

/** The checklist versions made from one PDF version: those whose PDF is gone are listed apart. */
export const madeFromPdf = (list: ChecklistVersionList, versionNo: number) =>
  list.versions.filter((v) => v.basedOn?.versionNo === versionNo && !v.basedOn.deleted)

const ORIGIN_ICON = { website: GlobeIcon, upload: UploadSimpleIcon, archive: ArchiveIcon } as const

interface VersionListProps {
  guidelineId: string
  /** Newest first. */
  versions: readonly GuidelineVersion[]
  isAdmin: boolean
  busy: boolean
  onView: (version: GuidelineVersion) => void
  onRename: (version: GuidelineVersion) => void
  onDelete: (version: GuidelineVersion) => void
  checklist?: ChecklistUnderPdfs
  /** What the newest version still needs for its checklist. */
  latestAction?: ReactNode
}

export default function VersionList({ guidelineId, versions, ...row }: VersionListProps) {
  return (
    <ol aria-label="Versions" className="divide-y divide-slate-100">
      {versions.map((version, i) => (
        <VersionRow key={version.id} guidelineId={guidelineId} version={version} previous={versions[i + 1] ?? null} isLatest={i === 0} {...row} />
      ))}
    </ol>
  )
}

interface VersionRowProps extends Omit<VersionListProps, 'versions'> {
  version: GuidelineVersion
  previous: GuidelineVersion | null
  isLatest: boolean
}

function VersionRow({ guidelineId, version, previous, isLatest, isAdmin, busy, onView, onRename, onDelete, checklist, latestAction }: VersionRowProps) {
  const Origin = ORIGIN_ICON[version.origin]
  return (
    <li aria-label={versionTitle(version)} className="px-5 md:px-6 py-4">
      <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-slate-900 break-words min-w-0">{versionTitle(version)}</p>
            {isLatest && <span className={`${BADGE} bg-blue-50 text-blue-700 ring-blue-200`}>Latest</span>}
            {version.reviewedAt === null && <span className={`${BADGE} bg-amber-50 text-amber-700 ring-amber-200`}>New</span>}
          </div>
          <p className="text-sm text-slate-600 mt-0.5 tabular-nums">
            {version.changeCounts ? changeSummary(version.changeCounts) : 'The first version'}
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 text-2xs text-slate-500 mt-1 tabular-nums">
            <Origin size={13} aria-hidden />
            <span>{originText(version)}{version.origin === 'archive' ? ', saved' : ','} {shownTime(version.createdAt)}</span>
            <span aria-hidden>·</span><span>{version.pageCount} {version.pageCount === 1 ? 'page' : 'pages'}</span>
            <span aria-hidden>·</span><span>{fileSize(version.fileSize)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 shrink-0">
          {previous && (
            <Link to={comparePath(guidelineId, previous.id, version.id)} className={buttonClasses('secondary', 'xs', 'mr-1')}>
              <GitDiffIcon size={14} aria-hidden />Compare with version {previous.versionNo}
            </Link>
          )}
          <button type="button" onClick={() => onView(version)} aria-label={`View version ${version.versionNo}`} title="View the document" className={ICON_BUTTON}>
            <EyeIcon size={16} />
          </button>
          {isAdmin && (
            <>
              <button type="button" onClick={() => onRename(version)} disabled={busy} aria-label={`Rename version ${version.versionNo}`} title="Rename" className={ICON_BUTTON}>
                <PencilSimpleIcon size={16} />
              </button>
              <button type="button" onClick={() => onDelete(version)} disabled={busy} aria-label={`Delete version ${version.versionNo}`} title="Delete" className={`${ICON_BUTTON} hover:!text-rose-600 hover:!bg-rose-50`}>
                <TrashIcon size={16} />
              </button>
            </>
          )}
        </div>
      </div>
      {isLatest && latestAction && <div className="mt-3 empty:hidden">{latestAction}</div>}
      {checklist && <ChecklistOfPdf guidelineId={guidelineId} versionNo={version.versionNo} checklist={checklist} />}
    </li>
  )
}

function ChecklistOfPdf({ guidelineId, versionNo, checklist: { list, ...actions } }: { guidelineId: string; versionNo: number; checklist: ChecklistUnderPdfs }) {
  const versions = madeFromPdf(list, versionNo)
  const draft = list.draft?.madeFrom === versionNo ? list.draft : null
  const currentId = list.versions[0]?.id ?? null
  return (
    <ChecklistVersionGroup guidelineId={guidelineId} label={`Checklist versions made from version ${versionNo}`} versions={versions}
      currentId={currentId} draft={draft} collapsible startOpen={versions.some((v) => v.id === currentId) || (actions.isAdmin && draft !== null)} {...actions} />
  )
}
