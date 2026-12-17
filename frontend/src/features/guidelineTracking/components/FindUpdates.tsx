import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ListChecksIcon } from '@phosphor-icons/react'
import Button, { buttonClasses } from '../../../components/ui/Button'
import { useIsOpen } from '../../../hooks/useIsOpen'
import { messageOf, suggestUpdates } from '../api'
import { updatesPath } from '../paths'
import { useUpdates } from '../useUpdates'
import { ErrorNote } from './Dialog'

interface FindUpdatesProps {
  guidelineId: string
  from: string
  to: string
  /** Has the changes judged that are still open. The updates follow from what the changes mean. */
  onPrepare?: () => Promise<void>
}

/** Looks for checklist items that the change concerns, and opens them for a decision. */
export default function FindUpdates({ guidelineId, from, to, onPrepare }: FindUpdatesProps) {
  const navigate = useNavigate()
  const isOpen = useIsOpen()
  // Only a shortcut: without it, the button below still works.
  const { updates } = useUpdates(guidelineId)
  const waiting = updates?.filter((u) => u.status === 'pending' && u.versionId === to).length ?? 0
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [isNothing, setIsNothing] = useState(false)

  async function find() {
    setBusy(true)
    setFailure(null)
    setIsNothing(false)
    try {
      await onPrepare?.()
      if (!isOpen()) return
      const { found, problem } = await suggestUpdates(guidelineId, from, to)
      if (!isOpen()) return
      if (found > 0) {
        navigate(updatesPath(guidelineId), problem ? { state: { notice: problem } } : undefined)
        return
      }
      setIsNothing(true)
      setFailure(problem)
    } catch (err) {
      setFailure(messageOf(err))
    }
    setBusy(false)
  }

  return (
    <div className="px-4 py-3 space-y-2 border-t border-slate-200 bg-white shrink-0">
      {isNothing && <p role="status" className="text-xs text-slate-600">Nothing in the checklist needs to change for this.</p>}
      {failure && <ErrorNote>{failure}</ErrorNote>}
      <div className="flex flex-col md:flex-row xl:flex-col gap-2">
        {waiting > 0 && (
          <Link to={updatesPath(guidelineId)} className={`${buttonClasses('primary', 'sm')} w-full`}>
            <ListChecksIcon size={16} aria-hidden />Review {waiting} {waiting === 1 ? 'update' : 'updates'}
          </Link>
        )}
        <Button variant="secondary" size="sm" fullWidth onClick={find} disabled={busy}>
          {waiting === 0 && <ListChecksIcon size={16} aria-hidden />}{busy ? 'Comparing with the checklist…' : 'Find checklist updates'}
        </Button>
      </div>
    </div>
  )
}
