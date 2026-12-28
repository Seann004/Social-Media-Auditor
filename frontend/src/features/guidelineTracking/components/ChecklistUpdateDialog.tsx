import { useEffect, useId, useState } from 'react'
import { WarningIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { compareVersions, messageOf, startChecklistUpdate } from '../api'
import { versionTitle } from '../format'
import type { ChecklistUpdateJob, GuidelineVersion, UpdateKind } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import { FIELD, LABEL } from './styles'

/** Below this, the two PDFs may not be the same guideline. */
const HARDLY_ALIKE = 0.5
const TEXT: Readonly<Record<UpdateKind, { title: string; start: string; what: string; cost: string }>> = {
  update: {
    title: 'Update checklist with AI', start: 'Start update',
    what: 'Claude reads what changed between the two PDFs and changes only the questions it touches. You review every change before the library uses it.',
    cost: 'It takes about 4 to 12 minutes and costs about $0.60 to $2.50 of the Claude credit.',
  },
  create: {
    title: 'Create checklist', start: 'Create checklist',
    what: 'Claude reads the whole PDF and writes a question for each requirement. You review them before the library uses them.',
    cost: 'It takes several minutes and costs about $1 to $2 of the Claude credit.',
  },
}

interface ChecklistUpdateDialogProps {
  guidelineId: string
  kind: UpdateKind
  /** Newest first: the checklist is brought up to the first. */
  pdfs: readonly GuidelineVersion[]
  /** The PDF the checklist was made from. Null when that is not known. */
  madeFromId: string | null
  onStarted: (job: ChecklistUpdateJob) => void
  onClose: () => void
}

/** Says what will be compared, how long it takes and what it costs, before anything is paid. */
export default function ChecklistUpdateDialog({ guidelineId, kind, pdfs: [to, ...earlier], madeFromId, onStarted, onClose }: ChecklistUpdateDialogProps) {
  const pickerId = useId()
  const [fromId, setFromId] = useState(earlier.some((v) => v.id === madeFromId) ? madeFromId : null)
  const [inPlace, setInPlace] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const from = kind === 'update' ? earlier.find((v) => v.id === fromId) ?? null : null
  const text = TEXT[kind]

  useEffect(() => {
    setInPlace(null)
    if (!from) return
    const controller = new AbortController()
    compareVersions(guidelineId, from.id, to.id, controller.signal)
      .then((found) => !controller.signal.aborted && setInPlace(found.inPlace ?? null))
      // Only the warning is missing then: the update itself reads both PDFs again.
      .catch(() => {})
    return () => controller.abort()
  }, [guidelineId, from?.id, to.id])

  async function start() {
    setBusy(true)
    setError(null)
    try {
      const { update } = await startChecklistUpdate(guidelineId, { kind, ...(from ? { fromVersionId: from.id } : {}), toVersionId: to.id })
      onStarted(update)
      onClose()
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <Dialog title={text.title} onClose={onClose} busy={busy} footer={
      <>
        <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button size="sm" onClick={() => void start()} disabled={busy || (kind === 'update' && !from)}>{busy ? 'Starting…' : text.start}</Button>
      </>
    }>
      <div className="space-y-4 text-sm text-slate-600">
        <p>{text.what}</p>
        {kind === 'update' && (
          <div>
            <label htmlFor={pickerId} className={LABEL}>The checklist was made from</label>
            <select id={pickerId} value={from?.id ?? ''} onChange={(e) => setFromId(e.target.value)} disabled={busy} className={FIELD}>
              {!from && <option value="">Choose a version</option>}
              {earlier.map((v) => <option key={v.id} value={v.id}>{versionTitle(v)}</option>)}
            </select>
          </div>
        )}
        <div>
          <p className={LABEL}>{kind === 'update' ? 'It is brought up to' : 'It is made from'}</p>
          <p className="font-medium text-slate-900 break-words">{versionTitle(to)}</p>
        </div>
        {from && inPlace !== null && inPlace < HARDLY_ALIKE && (
          <p role="alert" className="flex items-start gap-2 text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
            <WarningIcon size={16} weight="fill" className="shrink-0 mt-0.5 text-amber-600" aria-hidden />
            <span className="min-w-0">Only {Math.round(inPlace * 100)}% of version {from.versionNo} still stands in the same place in version {to.versionNo}. Check that both are the same guideline before you pay.</span>
          </p>
        )}
        <p>{text.cost}</p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Dialog>
  )
}
