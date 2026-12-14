import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftIcon } from '@phosphor-icons/react'
import { FOCUS } from './styles'

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={`inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 rounded-md ${FOCUS}`}>
      <ArrowLeftIcon size={13} weight="bold" aria-hidden />{children}
    </Link>
  )
}
