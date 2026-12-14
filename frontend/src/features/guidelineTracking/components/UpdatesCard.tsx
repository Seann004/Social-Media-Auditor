import { Link } from 'react-router-dom'
import { ListChecksIcon } from '@phosphor-icons/react'
import { buttonClasses } from '../../../components/ui/Button'
import { updatesPath } from '../paths'
import { useUpdates } from '../useUpdates'
import { CARD, FOCUS } from './styles'

interface UpdatesCardProps {
  guidelineId: string
  /** While the server works out what the newest version means for the checklist. */
  preparing: boolean
}

/** Leads to the checklist updates. Left out when there never were any. */
export default function UpdatesCard({ guidelineId, preparing }: UpdatesCardProps) {
  const { updates } = useUpdates(guidelineId)
  const waiting = updates?.filter((u) => u.status === 'pending').length ?? 0
  if (!preparing && !updates?.length) return null
  return (
    <section aria-label="Checklist updates" className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-3 px-5 md:px-6 py-4`}>
      <ListChecksIcon size={20} className="text-blue-600 shrink-0" aria-hidden />
      <p className="flex-1 min-w-[14rem] text-sm text-slate-700">
        {preparing
          ? <span className="animate-pulse">Working out what the new version means for the checklist…</span>
          : waiting > 0
            ? <strong className="font-semibold text-slate-900">{waiting} checklist {waiting === 1 ? 'update waits' : 'updates wait'} for a decision</strong>
            : 'Every checklist update is decided.'}
      </p>
      {waiting > 0 && <Link to={updatesPath(guidelineId)} className={buttonClasses('primary', 'xs')}>Review updates</Link>}
      {waiting === 0 && !preparing && <Link to={updatesPath(guidelineId)} className={`text-xs font-semibold text-blue-600 hover:text-blue-700 rounded-md ${FOCUS}`}>See what was decided</Link>}
    </section>
  )
}
