import type { AuditProject } from '../../../types'
import StatusBadge from './StatusBadge'

const SUBMISSION: Partial<Record<AuditProject['submissionStatus'], { label: string; look: string }>> = {
  pending_review: { label: 'Pending Review', look: 'text-amber-700 bg-amber-50 border-amber-200' },
  approved: { label: 'Approved', look: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  rejected: { label: 'Rejected', look: 'text-rose-700 bg-rose-50 border-rose-200' },
}

/** Where a project stands: its own status while it can be worked on, and what became of the submission. */
export default function ProjectStatus({ project }: { project: Pick<AuditProject, 'status' | 'submissionStatus'> }) {
  const submission = SUBMISSION[project.submissionStatus]
  return (
    <>
      {(project.submissionStatus === 'not_submitted' || project.submissionStatus === 'rejected') && <StatusBadge type="audit" status={project.status} />}
      {submission && <span className={`text-2xs px-2 py-0.5 rounded-md font-medium border ${submission.look}`}>{submission.label}</span>}
    </>
  )
}
