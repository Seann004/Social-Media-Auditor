import { useEffect, useId, useState, type FormEvent } from 'react'
import Button from '../../../components/ui/Button'
import { messageOf, TrackingApiError } from '../api'
import { FREQUENCY_LABEL } from '../format'
import type { Frequency, GuidelineSource, KnownSource, Preview, TrackRequest } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import Findings, { firstChoice, targetOf, type Reachable } from './Findings'
import RejectedWebsite, { type Rejection } from './RejectedWebsite'
import { FIELD, FOCUS, LABEL } from './styles'
import UploadInstead, { type UploadWay } from './UploadInstead'

interface TrackDialogProps {
  /** Opens the address, to show what is there before anything is saved. */
  onOpen: (url: string) => Promise<Preview>
  /** Shown where the page behind the dialog lists several guidelines. */
  guidelineName?: string
  /** The tracking being changed. Null when it is set up for the first time. */
  source: GuidelineSource | null
  /** Where the regulator publishes it, when this app knows. */
  suggested?: KnownSource
  /** How the PDF is uploaded when there is no website to check, or it keeps the app out. */
  upload: UploadWay
  onTrack: (request: TrackRequest) => Promise<void>
  onClose: () => void
}

const SLOW_MS = 20_000
const OPENING = 'Visiting the website and the pages it links to. Slow websites can take a minute.'
const STILL_OPENING = 'Still looking at the website and the pages it links to. When a website keeps automated visits out, the app also looks for a copy in the public archive. That can take a few minutes.'
const SAVING = 'Downloading the document. A large one from a slow website can take a few minutes.'
const SAVING_FROM_PAGE = 'Saving the document and looking at the other PDFs on this page. A large one from a slow website can take a few minutes.'

const fullAddress = (typed: string): string => {
  const address = typed.trim()
  return /^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `https://${address}`
}

export default function TrackDialog({ onOpen, guidelineName, source, suggested, upload, onTrack, onClose }: TrackDialogProps) {
  const formId = useId()
  const [address, setAddress] = useState(source?.url ?? suggested?.url ?? '')
  const [frequency, setFrequency] = useState<Frequency>(source?.frequency ?? 'weekly')
  const [found, setFound] = useState<{ url: string; preview: Reachable } | null>(null)
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState<'open' | 'track' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rejection, setRejection] = useState<Rejection | null>(null)
  const [isSlow, setIsSlow] = useState(false)

  useEffect(() => {
    if (busy !== 'open') return
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS)
    return () => {
      clearTimeout(timer)
      setIsSlow(false)
    }
  }, [busy])

  async function attempt(what: 'open' | 'track', work: () => Promise<void>) {
    setBusy(what)
    setError(null)
    setRejection(null)
    try {
      await work()
    } catch (err) {
      if (err instanceof TrackingApiError && err.problem) reject({ problem: err.problem, reason: err.message })
      else setError(messageOf(err))
    } finally {
      setBusy(null)
    }
  }

  function reject(why: Rejection) {
    setFound(null)
    setRejection(why)
  }

  function openAddress() {
    const url = fullAddress(address)
    void attempt('open', async () => {
      const preview = await onOpen(url)
      setAddress(url)
      if (preview.kind === 'blocked') return reject(preview)
      setFound({ url, preview })
      setChoice(firstChoice(preview, source))
    })
  }

  const target = found && targetOf(found.url, found.preview, choice)
  const saving = target?.mode === 'link' ? SAVING_FROM_PAGE : SAVING

  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || address.trim() === '') return
    if (!target) return openAddress()
    void attempt('track', async () => {
      await onTrack({ ...target, frequency })
      onClose()
    })
  }

  return (
    <Dialog
      title={source ? 'Change tracking' : 'Track a web address'}
      subtitle={guidelineName}
      onClose={onClose}
      // Opening an address saves nothing, so only the saving itself keeps the dialog open.
      busy={busy === 'track'}
      footer={
        <>
          {busy && (
            <p role="status" className="w-full text-xs text-slate-600">
              {busy === 'track' ? saving : isSlow ? STILL_OPENING : OPENING}
            </p>
          )}
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy === 'track'}>Cancel</Button>
          {found ? (
            <Button type="submit" form={formId} size="sm" disabled={busy !== null}>
              {busy === 'track' ? 'Saving…' : source ? 'Save tracking' : 'Start tracking'}
            </Button>
          ) : (
            <Button type="submit" form={formId} size="sm" disabled={busy !== null || address.trim() === ''} title={address.trim() === '' ? 'Enter a web address first' : undefined}>
              {busy === 'open' ? 'Opening the address…' : 'Open address'}
            </Button>
          )}
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor={`${formId}-url`} className={LABEL}>Web address</label>
          <input
            id={`${formId}-url`}
            data-autofocus
            value={address}
            onChange={(e) => {
              setAddress(e.target.value)
              setFound(null)
              setRejection(null)
            }}
            readOnly={busy !== null}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            className={FIELD}
          />
          {!source && suggested ? (
            <p className="text-xs text-slate-600 mt-1.5">
              The official address of “{suggested.title}”, {suggested.publisher}.{suggested.note ? ` ${suggested.note}` : ''}
            </p>
          ) : (
            <p className="text-2xs text-slate-500 mt-1.5">The regulator's page for this guideline works best: when a new edition gets a new file, the page still leads to it.</p>
          )}
        </div>
        {!source && !found && !rejection && (
          <p className="text-xs text-slate-600">
            No website to check?{' '}
            <UploadInstead way={upload} onLeave={onClose} className={`font-semibold text-blue-600 hover:text-blue-700 rounded-sm ${FOCUS}`}>Skip, and upload the PDF</UploadInstead>
          </p>
        )}
        {found && <Findings formId={formId} preview={found.preview} choice={choice} onChoose={setChoice} disabled={busy !== null} />}
        {found && (
          <div>
            <label htmlFor={`${formId}-often`} className={LABEL}>Check for changes</label>
            <select id={`${formId}-often`} value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)} disabled={busy !== null} className={FIELD}>
              {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((key) => <option key={key} value={key}>{FREQUENCY_LABEL[key]}</option>)}
            </select>
          </div>
        )}
        {rejection && <RejectedWebsite {...rejection} isChange={source !== null} upload={upload} onRetry={openAddress} onLeave={onClose} />}
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}
