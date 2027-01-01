import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { acceptFoundPdf, bringBackFoundPdf, dismissFoundPdf, fetchFoundPdfs, isNotThere, messageOf } from '../api'
import type { FoundPdf, TrackingState } from '../types'
import { ErrorNote } from './Dialog'
import FoundPdfRow, { type FoundPdfActions } from './FoundPdfRow'
import { FOCUS } from './styles'

interface FoundPdfsProps {
  guidelineId: string
  isAdmin: boolean
  /** While something else on the page is at work. */
  disabled: boolean
  /** Changes with each check and each saved or deleted version: the list may be another one then. */
  stamp: string
  /** A PDF became a version. */
  onSaved: (state: TrackingState, text: string) => void
  onWorking: (isWorking: boolean) => void
}

/** As on the server: a PDF that did not open in this many checks is left to an admin. */
const MAX_TRIES = 3

const FLAG_ORDER: readonly FoundPdf['flag'][] = ['likely', 'older', 'part', 'unsure', 'different', null]
const mostLikelyFirst = (a: FoundPdf, b: FoundPdf): number =>
  FLAG_ORDER.indexOf(a.flag) - FLAG_ORDER.indexOf(b.flag) || Number(a.problem !== null) - Number(b.problem !== null) || (b.share ?? 0) - (a.share ?? 0)

/** The PDFs on the website that may be this guideline, until an admin has decided on each. */
export default function FoundPdfs({ guidelineId, isAdmin, disabled, stamp, onSaved, onWorking }: FoundPdfsProps) {
  const [pdfs, setPdfs] = useState<readonly FoundPdf[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  /** Turned down before the page was opened. The others can still be brought back. */
  const [dismissedBefore, setDismissedBefore] = useState<readonly string[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'move' | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchFoundPdfs(guidelineId, controller.signal)
      .then(({ foundPdfs }) => {
        if (controller.signal.aborted) return
        setPdfs(foundPdfs)
        setDismissedBefore((ids) => ids ?? foundPdfs.filter((p) => p.status === 'dismissed').map((p) => p.id))
        setLoadError(null)
      })
      .catch((err: unknown) => !controller.signal.aborted && !isNotThere(err) && setLoadError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, stamp, attempt])

  const decide = useCallback(async (what: 'save' | 'move', work: () => Promise<{ foundPdfs: FoundPdf[] }>) => {
    setBusy(what)
    setError(null)
    onWorking(true)
    try {
      setPdfs((await work()).foundPdfs)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(null)
      onWorking(false)
    }
  }, [onWorking])

  const actions: FoundPdfActions | null = isAdmin ? {
    disabled: disabled || busy !== null,
    onUse: (pdf, as) => void decide('save', async () => {
      const done = await acceptFoundPdf(guidelineId, pdf.id, as)
      onSaved(done.state, `${pdf.label} is saved as ${as === 'newest' ? 'the newest version' : 'version 1'}.`)
      return done
    }),
    onDismiss: (pdf) => void decide('move', () => dismissFoundPdf(guidelineId, pdf.id)),
    onBringBack: (pdf) => void decide('move', () => bringBackFoundPdf(guidelineId, pdf.id)),
  } : null

  const sorted = [...pdfs].sort(mostLikelyFirst)
  const waiting = sorted.filter((p) => p.status === 'waiting' && (p.readAt !== null || p.tries >= MAX_TRIES) && (p.flag !== 'different' || p.isFollowed))
  const dismissed = sorted.filter((p) => p.status === 'dismissed' && (p.isFollowed || !dismissedBefore?.includes(p.id)))

  if (loadError && pdfs.length === 0) {
    return (
      <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
        <ErrorNote>{loadError}</ErrorNote>
        <Button variant="secondary" size="xs" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </div>
    )
  }
  if (waiting.length + dismissed.length === 0) return null

  const rows = (list: readonly FoundPdf[]) => list.map((pdf) => <FoundPdfRow key={pdf.id} pdf={pdf} actions={actions} />)
  return (
    <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
      <h3 className="text-sm font-semibold text-slate-900">{waiting.length > 0 ? `New PDFs found (${waiting.length})` : 'Other PDFs on the website'}</h3>
      {error && <ErrorNote>{error}</ErrorNote>}
      {busy === 'save' && <p role="status" className="text-xs text-slate-600">Downloading the document. A large one from a slow website can take a few minutes.</p>}
      {waiting.length > 0 && <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100">{rows(waiting)}</ul>}
      <Fold count={dismissed.length} text={`${dismissed.length} not this document`}>{rows(dismissed)}</Fold>
    </div>
  )
}

function Fold({ count, text, children }: { count: number; text: string; children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  if (count === 0) return null
  return (
    <div>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className={`inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded ${FOCUS}`}>
        <CaretRightIcon size={12} weight="bold" className={`transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden />{text}
      </button>
      {isOpen && <ul className="mt-2 border border-slate-200 rounded-lg divide-y divide-slate-100">{children}</ul>}
    </div>
  )
}
