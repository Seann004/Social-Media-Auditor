import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { PossibleVersion as Possible } from '../types'
import { FOCUS } from './styles'

interface PossibleVersionProps {
  possible: Possible
  /** Null for someone who can only look. */
  actions: { onAccept: () => void; onDismiss: () => void; busy: boolean } | null
}

/** A PDF a check found whose text is only partly like the current version: the admin says whether it is the next edition. */
export default function PossibleVersion({ possible, actions }: PossibleVersionProps) {
  return (
    <div role="group" aria-label="Possible new version" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
      <p className="min-w-0 flex-1 basis-64 text-xs text-amber-900 break-words">
        <a href={possible.url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 font-semibold text-amber-900 underline hover:text-amber-700 rounded-sm ${FOCUS}`}>
          {possible.label}<ArrowSquareOutIcon size={12} className="shrink-0" aria-label="opens in a new tab" />
        </a>{' '}
        keeps {Math.round(possible.share * 100)}% of the current version's text. Is it the next edition?
      </p>
      {actions && (
        <div className="flex flex-wrap gap-2">
          <Button size="xs" onClick={actions.onAccept} disabled={actions.busy}>Accept</Button>
          <Button variant="secondary" size="xs" onClick={actions.onDismiss} disabled={actions.busy}>Not this one</Button>
        </div>
      )}
    </div>
  )
}
