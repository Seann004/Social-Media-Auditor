import {
  CheckCircleIcon as CheckCircle,
  CircleHalfIcon as CircleHalf,
  MinusCircleIcon as MinusCircle,
  XCircleIcon as XCircle,
} from '@phosphor-icons/react'
import type { ChecklistItemStatus } from '../../types'

/** The four answers, as buttons. */
export const ANSWER_BUTTONS: readonly { value: ChecklistItemStatus; label: string; icon: typeof CheckCircle; active: string; inactive: string }[] = [
  { value: 'compliant', label: 'Yes', icon: CheckCircle,
    active: 'bg-emerald-600 text-white ring-emerald-600',
    inactive: 'bg-white text-slate-500 ring-slate-200 hover:ring-emerald-300 hover:text-emerald-600' },
  { value: 'non_compliant', label: 'No', icon: XCircle,
    active: 'bg-rose-600 text-white ring-rose-600',
    inactive: 'bg-white text-slate-500 ring-slate-200 hover:ring-rose-300 hover:text-rose-600' },
  { value: 'partially', label: 'Partially', icon: CircleHalf,
    active: 'bg-amber-500 text-white ring-amber-500',
    inactive: 'bg-white text-slate-500 ring-slate-200 hover:ring-amber-300 hover:text-amber-600' },
  { value: 'not_applicable', label: 'N/A', icon: MinusCircle,
    active: 'bg-slate-500 text-white ring-slate-500',
    inactive: 'bg-white text-slate-500 ring-slate-200 hover:ring-slate-400 hover:text-slate-600' },
]

export const STATUS_LABELS: Readonly<Record<ChecklistItemStatus, string>> = {
  not_started: 'Not started',
  compliant: 'Yes',
  non_compliant: 'No',
  partially: 'Partially',
  not_applicable: 'N/A',
  needs_review: 'Flagged',
}
