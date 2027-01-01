import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftIcon as ArrowLeft, CaretDownIcon as CaretDown } from '@phosphor-icons/react'
import type { AuditProject } from '../../../types'
import ProjectStatus from '../components/ProjectStatus'

interface Props {
  project: Pick<AuditProject, 'name' | 'notes' | 'status' | 'submissionStatus'>
  answered: number
  total: number
  /** The button that opens the AI checks. */
  aiEvidence: ReactNode
  /** The Submit button, or where the part stands. */
  submit: ReactNode
  /** Messages under the row. */
  children: ReactNode
}

/** The auditor's top row: which project, how far along, the AI checks and Submit. */
export default function AuditorHeader({ project, answered, total, aiEvidence, submit, children }: Props) {
  const [showsNotes, setShowsNotes] = useState(false)
  const notesId = useId()
  return (
    <div className="border-b border-slate-200 bg-white px-4 py-3 md:px-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-2">
          <Link to="/projects" aria-label="Back to Audits" title="Back to Audits"
            className="-ml-1.5 mt-px shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-blue-600">
            <ArrowLeft size={16} weight="bold" />
          </Link>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="min-w-0 break-words text-lg font-semibold tracking-tight text-slate-900">{project.name}</h1>
            <ProjectStatus project={project} />
            {project.notes && (
              <button type="button" aria-expanded={showsNotes} aria-controls={showsNotes ? notesId : undefined} onClick={() => setShowsNotes((v) => !v)}
                className="inline-flex items-center gap-1 rounded text-xs font-medium text-blue-600 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
                Project notes <CaretDown size={11} weight="bold" aria-hidden="true" className={`transition-transform ${showsNotes ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {total > 0 && <p className="mr-1 whitespace-nowrap text-sm font-medium tabular-nums text-slate-600">{answered} of {total} answered</p>}
          {aiEvidence}
          {submit}
        </div>
      </div>
      {showsNotes && project.notes && (
        <div id={notesId} className="mt-3 max-w-3xl space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{project.notes}</p>
          <p className="text-xs text-slate-500">Your head auditor can see your answers as you save them.</p>
        </div>
      )}
      {children}
    </div>
  )
}
