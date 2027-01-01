import { Link } from 'react-router-dom'
import type { SharedFromView } from '../types'

interface Props {
  from: SharedFromView
  /** False for an auditor, who is told whom to ask instead of where to go. */
  canChange: boolean
}

/** Says whose test accounts a project uses. Someone who can't open that project isn't told its name. */
export default function SharedSetupNote({ from, canChange }: Props) {
  return (
    <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
      {!canChange ? (
        'This project uses the test accounts of another project. Only the head auditor can connect or change them.'
      ) : from.projectId === null || from.title === null ? (
        'This project uses the test accounts of another project. Only someone who can open that project can connect or change them.'
      ) : (
        <>
          This project uses the test accounts of{' '}
          <Link
            to={`/projects/${encodeURIComponent(from.projectId)}`}
            className="break-words rounded font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {from.title}
          </Link>
          . Connect or change them there.
        </>
      )}
    </p>
  )
}
