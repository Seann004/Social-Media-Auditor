import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { HandPalmIcon } from '@phosphor-icons/react'
import Button, { buttonClasses } from '../../../components/ui/Button'
import type { BlockedBy } from '../types'

export interface Rejection {
  problem: BlockedBy
  /** In words, from the server. */
  reason: string
}

interface RejectedWebsiteProps extends Rejection {
  /** Another website is tracked already, and stays. */
  isChange: boolean
  /** Null for a guideline that does not exist yet: the Generator makes one from a PDF. */
  uploadTo: string | null
  onRetry: () => void
  /** The link leads to another page or dialog. */
  onLeave: () => void
}

/** Why a website was not added: its first check did not work, so later checks would not either. */
export default function RejectedWebsite({ problem, reason, isChange, uploadTo, onRetry, onLeave }: RejectedWebsiteProps) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' })
  }, [reason])
  return (
    <div ref={box} role="alert" className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-3">
      <HandPalmIcon size={16} weight="fill" className="shrink-0 mt-0.5 text-amber-600" aria-hidden />
      <div className="min-w-0 space-y-1.5 break-words">
        <p className="font-semibold">{isChange ? 'It was not changed' : 'It was not added'}</p>
        <p>{reason}</p>
        <p>
          {problem === 'refused' ? 'The app cannot check this website by itself.' : 'The website may be down for a while. Try again later.'}
          {isChange && ' The website that is tracked now stays.'}
          {uploadTo === null && ' You can also make the guideline from its PDF in the Generator.'}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {problem === 'unreachable' && <Button size="xs" onClick={onRetry}>Try again</Button>}
          <Link to={uploadTo ?? '/generator'} onClick={onLeave} className={buttonClasses('secondary', 'xs')}>{uploadTo ? 'Upload the PDF instead' : 'Open the Generator'}</Link>
        </div>
      </div>
    </div>
  )
}
