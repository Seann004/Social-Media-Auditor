import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ListBulletsIcon } from '@phosphor-icons/react'
import { buttonClasses } from '../../../components/ui/Button'
import { fetchChecklistVersions } from '../api'
import { questionChanges } from '../format'
import { checklistPath } from '../paths'
import type { ChecklistVersionList } from '../types'
import { CARD } from './styles'

/** The checklist version the library uses, and for admins the way to the editor. Left out when there is none. */
export default function ChecklistCard({ guidelineId, isAdmin }: { guidelineId: string; isAdmin: boolean }) {
  const [list, setList] = useState<ChecklistVersionList | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchChecklistVersions(guidelineId, controller.signal)
      .then((found) => !controller.signal.aborted && setList(found))
      // Not worth a message here: the page itself still works.
      .catch(() => {})
    return () => controller.abort()
  }, [guidelineId])

  const current = list?.versions[0]
  if (!current) return null
  return (
    <section aria-label="Checklist" className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-3 px-5 md:px-6 py-4`}>
      <ListBulletsIcon size={20} className="text-blue-600 shrink-0" aria-hidden />
      <div className="flex-1 min-w-[14rem] text-sm text-slate-700">
        <p><strong className="font-semibold text-slate-900">Checklist v{current.number}</strong> · {current.itemCount} {current.itemCount === 1 ? 'question' : 'questions'}</p>
        {isAdmin && list.draft && <p className="text-xs text-amber-800 mt-0.5">Unsaved changes: {questionChanges(list.draft.changes)}</p>}
      </div>
      {isAdmin && <Link to={checklistPath(guidelineId)} className={buttonClasses('secondary', 'xs')}>Edit checklist</Link>}
    </section>
  )
}
