import { ArrowDownIcon, ArrowUpIcon } from '@phosphor-icons/react'
import type { OffScreen } from '../useOffScreen'
import { FOCUS } from './styles'

interface OffScreenNoteProps {
  note: OffScreen
  onHover: (changeId: number | null) => void
  onGo: (changeId: number) => void
}

/** Says where the match of the change pointed at is, at the edge of the document it is beyond. */
export default function OffScreenNote({ note: { changeId, page, edge }, onHover, onGo }: OffScreenNoteProps) {
  const Arrow = edge === 'top' ? ArrowUpIcon : ArrowDownIcon
  return (
    <button type="button" data-points onClick={() => onGo(changeId)} onMouseEnter={() => onHover(changeId)} onMouseLeave={() => onHover(null)}
      className={`pointer-events-auto absolute left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-md ${
        edge === 'top' ? 'top-3' : 'bottom-12'} ${FOCUS}`}>
      <Arrow size={14} weight="bold" aria-hidden />On page {page}. Click to go there
    </button>
  )
}
