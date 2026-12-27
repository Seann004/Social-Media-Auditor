import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { foundTone, shownDate } from '../format'
import type { FoundPdf } from '../types'
import { BADGE, FOCUS } from './styles'

export interface FoundPdfActions {
  disabled: boolean
  onUse: (pdf: FoundPdf, as: 'newest' | 'oldest') => void
  onDismiss: (pdf: FoundPdf) => void
  onBringBack: (pdf: FoundPdf) => void
}

const SAVE_AS = { newest: 'Use as new version', oldest: 'Save as earlier version' } as const

/** One PDF from the website: its name, what it seems to be, and what an admin can do with it. */
export default function FoundPdfRow({ pdf, actions }: { pdf: FoundPdf; actions: FoundPdfActions | null }) {
  const { label, badge } = foundTone(pdf)
  const [first, second] = pdf.flag === 'older' ? (['oldest', 'newest'] as const) : (['newest', 'oldest'] as const)
  return (
    <li aria-label={pdf.label} className="px-3 py-3 space-y-2">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <a href={pdf.url} target="_blank" rel="noreferrer" title={pdf.url} className={`min-w-0 text-sm font-medium text-blue-600 hover:text-blue-700 break-words rounded-sm ${FOCUS}`}>
            {pdf.label}<ArrowSquareOutIcon size={12} className="inline-block ml-1 align-baseline" aria-label="opens in a new tab" />
          </a>
          <span className={`${BADGE} ${badge}`}>{label}</span>
          {pdf.share !== null && <span className="text-xs text-slate-500 tabular-nums" title="How much of the most alike saved version is in this PDF">{Math.round(pdf.share * 100)}% shared</span>}
        </p>
        <p className="text-2xs text-slate-500 mt-0.5 break-words">Found {shownDate(pdf.foundAt)}{pdf.problem ? `. ${pdf.problem}` : ''}</p>
      </div>
      {actions && (
        <div className="flex flex-wrap gap-2">
          {pdf.status === 'dismissed' ? (
            <Button variant="secondary" size="xs" disabled={actions.disabled} onClick={() => actions.onBringBack(pdf)}>Bring back</Button>
          ) : (
            <>
              <Button variant="secondary" size="xs" disabled={actions.disabled} onClick={() => actions.onUse(pdf, first)}>{SAVE_AS[first]}</Button>
              <Button variant="ghost" size="xs" disabled={actions.disabled} onClick={() => actions.onUse(pdf, second)}>{SAVE_AS[second]}</Button>
              <Button variant="ghost" size="xs" disabled={actions.disabled} onClick={() => actions.onDismiss(pdf)}>Not this document</Button>
            </>
          )}
        </div>
      )}
    </li>
  )
}
