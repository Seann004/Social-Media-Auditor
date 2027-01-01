import type { ReactNode } from 'react'
import { LockIcon as Lock } from '@phosphor-icons/react'
import type { AuditorWork } from '../types'

interface Props {
  work: AuditorWork
  /** The Submit button, for a part that is still open. */
  children: ReactNode
}

/** Where an auditor's own part stands. */
export default function PartStatus({ work, children }: Props) {
  if (work.mySubmittedAt !== null) {
    return (
      <span className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg">
        <Lock size={13} className="shrink-0" /> You submitted your part
      </span>
    )
  }
  if (work.myItemCount === 0) {
    return <span className="px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg">Nothing is assigned to you in this project yet</span>
  }
  return <>{children}</>
}
