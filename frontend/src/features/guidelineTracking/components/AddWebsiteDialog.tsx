import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import Button from '../../../components/ui/Button'
import { createGuidelineFromPdf, previewAddress, previewNewAddress, trackAddress, trackNewGuideline } from '../api'
import { uploadPath, versionsPath } from '../paths'
import type { KnownSource } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import TrackDialog from './TrackDialog'
import { FIELD, LABEL } from './styles'
import UploadVersionDialog from './UploadVersionDialog'

/** The same limit as the server's (MAX_NAME_CHARS). */
export const MAX_NAME_CHARS = 200

type Named = { id: string; name: string }
type Target = { kind: 'library'; guideline: Named } | { kind: 'own'; name: string; isSkipped: boolean }

interface AddWebsiteDialogProps {
  /** Every library guideline, to keep a new name from repeating one. */
  library: readonly Named[]
  /** The library guidelines whose website is not tracked yet: the ones that can be linked. */
  untracked: readonly Named[]
  known: ReadonlyMap<string, KnownSource>
  /** After tracking, or a guideline without a website, is saved. `created` is true when a new guideline was made. */
  onAdded: (text: string, created: boolean) => void
  onClose: () => void
}

const cleanName = (name: string): string => name.replace(/\s+/g, ' ').trim()

/** Adds a website to track: first which guideline it is for, then its address. Without a website, its PDF. */
export default function AddWebsiteDialog({ library, untracked, known, onAdded, onClose }: AddWebsiteDialogProps) {
  const formId = useId()
  const navigate = useNavigate()
  const [kind, setKind] = useState<Target['kind']>('library')
  const [picked, setPicked] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [target, setTarget] = useState<Target | null>(null)

  function next(e: FormEvent) {
    e.preventDefault()
    if (kind === 'library') {
      const guideline = untracked.find((g) => g.id === picked)
      if (!guideline) return setError('Choose a guideline.')
      return setTarget({ kind: 'library', guideline })
    }
    const cleaned = cleanName(name)
    if (cleaned === '') return setError('Give the guideline a name.')
    const taken = library.find((g) => cleanName(g.name).toLowerCase() === cleaned.toLowerCase())
    if (taken) return setError(`A guideline called "${taken.name}" is already in the library.`)
    setTarget({ kind: 'own', name: cleaned, isSkipped: false })
  }

  if (target?.kind === 'library') {
    const { id, name: shown } = target.guideline
    return (
      <TrackDialog onOpen={(url) => previewAddress(id, url)} guidelineName={shown} source={null} suggested={known.get(id)} upload={uploadPath(id)} onClose={onClose}
        onTrack={async (request) => onAdded(`${shown}: ${(await trackAddress(id, request)).check.detail ?? 'It is tracked now.'}`, false)} />
    )
  }
  if (target?.kind === 'own' && target.isSkipped) {
    return (
      <UploadVersionDialog creates={target.name} hasVersions={false} sourceUrl={null} onClose={onClose} onUpload={async (request) => {
        const { guidelineId } = await createGuidelineFromPdf(target.name, request)
        onAdded(`${target.name} is added.`, true)
        navigate(versionsPath(guidelineId))
      }} />
    )
  }
  if (target?.kind === 'own') {
    return (
      <TrackDialog onOpen={(url) => previewNewAddress(target.name, url)} guidelineName={target.name} source={null} upload={() => setTarget({ ...target, isSkipped: true })} onClose={onClose}
        onTrack={async (request) => onAdded(`${target.name} is added. ${(await trackNewGuideline(target.name, request)).check.detail ?? 'It is tracked now.'}`, true)} />
    )
  }

  const choose = (value: Target['kind']) => { setKind(value); setError(null) }
  return (
    <Dialog
      title="Add website"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} size="sm">Next</Button>
        </>
      }
    >
      <form id={formId} onSubmit={next} className="space-y-4" noValidate>
        <fieldset>
          <legend className={LABEL}>Which guideline is this website for?</legend>
          <div className="space-y-3">
            <Choice formId={formId} value="library" kind={kind} onChoose={choose} title="A guideline in the library" hint="Its checklist is there already. Only guidelines whose website is not tracked yet are listed.">
              {kind === 'library' && (
                untracked.length === 0
                  ? <p className="text-xs text-slate-500 mt-2">The website of every guideline in the library is tracked already.</p>
                  : (
                    <div className="mt-2">
                      <label htmlFor={`${formId}-pick`} className="sr-only">Guideline</label>
                      <select id={`${formId}-pick`} value={picked} onChange={(e) => { setPicked(e.target.value); setError(null) }} className={FIELD}>
                        <option value="">Choose a guideline</option>
                        {untracked.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select>
                    </div>
                  )
              )}
            </Choice>
            <Choice formId={formId} value="own" kind={kind} onChoose={choose} title="Create my own" hint="Makes a new guideline with no checklist items yet. Its document is saved as version 1.">
              {kind === 'own' && (
                <div className="mt-2">
                  <label htmlFor={`${formId}-name`} className="sr-only">Name of the guideline</label>
                  <input id={`${formId}-name`} value={name} maxLength={MAX_NAME_CHARS} autoComplete="off" placeholder="Name of the guideline"
                    onChange={(e) => { setName(e.target.value); setError(null) }} className={FIELD} />
                </div>
              )}
            </Choice>
          </div>
        </fieldset>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}

interface ChoiceProps {
  formId: string
  value: Target['kind']
  kind: Target['kind']
  onChoose: (value: Target['kind']) => void
  title: string
  hint: string
  children: ReactNode
}

function Choice({ formId, value, kind, onChoose, title, hint, children }: ChoiceProps) {
  return (
    <div className={`rounded-lg border px-3 py-2.5 transition-colors ${kind === value ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200'}`}>
      <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
        <input type="radio" name={`${formId}-kind`} checked={kind === value} onChange={() => onChoose(value)} aria-describedby={`${formId}-${value}-hint`} className="mt-1.5 accent-blue-600" />
        <span className="min-w-0">{title}</span>
      </label>
      <p id={`${formId}-${value}-hint`} className="text-2xs text-slate-500 pl-6">{hint}</p>
      {children}
    </div>
  )
}
