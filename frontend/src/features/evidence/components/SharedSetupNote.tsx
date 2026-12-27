import { Link } from 'react-router-dom'
import type { SharedFromView } from '../types'

/** Says whose test accounts a project uses. Someone who can't open that project isn't told its name. */
export default function SharedSetupNote({ from }: { from: SharedFromView }) {
  return (
    <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200">
      {from.projectId === null || from.title === null ? (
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
