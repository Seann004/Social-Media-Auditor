import { Link } from 'react-router-dom'
import { CheckCircleIcon, CircleNotchIcon, SparkleIcon } from '@phosphor-icons/react'
import Button, { buttonClasses } from '../../../components/ui/Button'
import { checklistPath } from '../paths'
import type { ChecklistUpdateJob, ChecklistVersionList, GuidelineVersion, UpdateKind } from '../types'

interface ChecklistUpdateActionProps {
  guidelineId: string
  /** Newest first. */
  pdfs: readonly GuidelineVersion[]
  list: ChecklistVersionList
  job: ChecklistUpdateJob | null
  isAdmin: boolean
  /** Asks before anything is paid. */
  onOpen: (kind: UpdateKind) => void
}

/** What the newest PDF still needs: a checklist, an update of it, a review, or nothing. */
export default function ChecklistUpdateAction({ guidelineId, pdfs, list, job, isAdmin, onOpen }: ChecklistUpdateActionProps) {
  const [newest] = pdfs
  const current = list.versions[0]
  if (!newest) return null

  if (job?.status === 'running') {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs font-medium text-blue-700">
        <CircleNotchIcon size={14} weight="bold" className="animate-spin" aria-hidden />
        {job.kind === 'create' ? 'Checklist is being created. You can leave this page.' : 'Update running. You can leave this page.'}
      </p>
    )
  }
  if (job?.status === 'review') {
    return isAdmin ? <Link to={checklistPath(guidelineId)} className={buttonClasses('primary', 'xs')}>Review changes</Link> : null
  }
  if (current?.basedOn && !current.basedOn.deleted && current.basedOn.versionNo === newest.versionNo) return <Settled>Checklist made from this version</Settled>
  // Only while the checklist is still made from the PDF that was compared.
  const isChecked = job?.status === 'nothing_changed' && job.to.id === newest.id && (!current?.basedOn || current.basedOn.versionNo === job.from?.versionNo)
  if (current && isChecked) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Settled>Checked, nothing to change</Settled>
        {isAdmin && <Button variant="ghost" size="xs" onClick={() => onOpen('update')}>Check again</Button>}
      </div>
    )
  }
  if (!isAdmin || (current && pdfs.length < 2)) return null

  const wentWrong = (job?.status === 'failed' || job?.status === 'stopped') && job.to.id === newest.id ? job.reason : null
  const kind = current ? 'update' : 'create'
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button size="xs" onClick={() => onOpen(kind)}>
        <SparkleIcon size={14} weight="fill" aria-hidden />{kind === 'update' ? 'Update checklist with AI' : 'Create checklist'}
      </Button>
      {wentWrong && <p className="min-w-0 text-xs text-rose-700 break-words">{wentWrong}</p>}
    </div>
  )
}

function Settled({ children }: { children: string }) {
  return <p className="flex items-center gap-1.5 text-xs text-emerald-700"><CheckCircleIcon size={14} weight="fill" aria-hidden />{children}</p>
}
