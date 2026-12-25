import { useState } from 'react'
import { ArchiveIcon, CheckCircleIcon, HandPalmIcon } from '@phosphor-icons/react'
import { shownDate } from '../format'
import type { GuidelineSource, Preview, TrackRequest } from '../types'
import { FOCUS, LABEL } from './styles'

/** The choice that stands for the page's own words, beside the addresses of the documents it links to. */
const PAGE_TEXT = 'page'
/** Up to this many PDFs from linked pages show without folding: a button that hides fewer saves nothing. */
const FOLD_AFTER = 3

export function firstChoice(preview: Preview, source: GuidelineSource | null): string {
  if (preview.kind !== 'page') return preview.url
  if (source?.mode === 'page') return PAGE_TEXT
  const current = preview.documents.find((d) => d.url === source?.documentUrl)
  return current?.url ?? preview.suggestedUrl ?? preview.documents[0]?.url ?? PAGE_TEXT
}

/** What the admin chose to track at an address, without how often. */
export function targetOf(url: string, preview: Preview, choice: string, source: GuidelineSource | null): Omit<TrackRequest, 'frequency'> {
  if (preview.kind === 'blocked') {
    // The same address as before keeps the document chosen then: it cannot be chosen again now.
    const known = source?.url === url ? source : null
    return { url, mode: known?.mode ?? 'file', ...(known?.mode === 'link' && known.documentUrl ? { documentUrl: known.documentUrl } : {}), evenIfBlocked: true }
  }
  if (preview.kind === 'pdf') return { url, mode: 'file' }
  return choice === PAGE_TEXT ? { url, mode: 'page' } : { url, mode: 'link', documentUrl: choice }
}

interface FindingsProps {
  formId: string
  preview: Preview
  choice: string
  onChoose: (choice: string) => void
  disabled: boolean
}

/** What is at an address: a PDF, a page with documents to choose from, or a website that keeps the app out. */
export default function Findings({ formId, preview, choice, onChoose, disabled }: FindingsProps) {
  if (preview.kind === 'blocked') return <Blocked reason={preview.reason} />
  return (
    <>
      {preview.archivedAt && (
        <p className="flex items-start gap-2 text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
          <ArchiveIcon size={16} className="shrink-0 mt-0.5" aria-hidden />
          <span>The website {preview.because === 'unreachable' ? 'did not answer' : 'refuses automated visits'}, so this is the Internet Archive's copy of {shownDate(preview.archivedAt)}. {preview.because === 'unreachable' ? 'Later checks try the website first.' : 'Later checks use its newest copy.'}</span>
        </p>
      )}
      {preview.kind === 'pdf' ? (
        <p className="flex items-center gap-2 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5">
          <CheckCircleIcon size={16} weight="fill" className="shrink-0" />
          This address is a PDF of {preview.pageCount} {preview.pageCount === 1 ? 'page' : 'pages'}.
        </p>
      ) : <Documents formId={formId} preview={preview} choice={choice} onChoose={onChoose} disabled={disabled} />}
    </>
  )
}

function Blocked({ reason }: { reason: string }) {
  return (
    <div className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
      <HandPalmIcon size={16} weight="fill" className="shrink-0 mt-0.5 text-amber-600" aria-hidden />
      <div className="min-w-0 space-y-1.5 break-words">
        <p>{reason}</p>
        <p>You can track it anyway. The app keeps trying. The admins get a reminder, at most once a month, to look at the website and upload a new edition, or to choose the document once the website opens.</p>
      </div>
    </div>
  )
}

function Documents({ formId, preview, choice, onChoose, disabled }: FindingsProps & { preview: Extract<Preview, { kind: 'page' }> }) {
  // What was chosen when the list first showed stays in view, so choosing another PDF never hides it.
  const [firstChosen] = useState(choice)
  const [showAll, setShowAll] = useState(false)
  const folded = preview.documents.filter((d) => d.foundOn && d.url !== preview.suggestedUrl && d.url !== firstChosen)
  const hidden = showAll || folded.length <= FOLD_AFTER ? new Set<string>() : new Set(folded.map((d) => d.url))
  const choices = [
    ...preview.documents.filter((d) => !hidden.has(d.url)).map((d) => ({ value: d.url, title: d.label, hint: d.url, foundOn: d.foundOn?.title || null })),
    { value: PAGE_TEXT, title: 'The text of this page', hint: 'For a guideline written on the page itself. The page is saved as a PDF.', foundOn: null },
  ]
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className={LABEL}>
        {preview.documents.length > 0 ? 'Which document is this guideline?' : 'No PDF on this page or the pages it links to. Track its own text instead?'}
      </legend>
      <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
        {choices.map(({ value, title, hint, foundOn }) => (
          <label key={value} className={`flex items-start gap-2.5 px-3 py-2.5 text-sm cursor-pointer ${choice === value ? 'bg-blue-50 text-slate-900' : 'text-slate-700 hover:bg-slate-50'}`}>
            <input type="radio" name={`${formId}-document`} checked={choice === value} onChange={() => onChoose(value)} className="mt-1.5 accent-blue-600 shrink-0" />
            <span className="min-w-0">
              <span className="block break-words">{title}</span>
              {foundOn && <span className="block text-2xs text-slate-600 break-words">on {foundOn}</span>}
              <span className="block text-2xs text-slate-500 truncate" title={hint}>{hint}</span>
            </span>
          </label>
        ))}
      </div>
      {hidden.size > 0 && (
        <button type="button" onClick={() => setShowAll(true)} className={`mt-2 text-xs font-medium text-blue-600 hover:text-blue-700 text-left rounded ${FOCUS}`}>
          Show {hidden.size} more from linked pages
        </button>
      )}
      {(preview.unopened ?? 0) > 0 && (
        <p className="mt-1.5 text-2xs text-slate-500">
          {preview.unopened} linked {preview.unopened === 1 ? 'page' : 'pages'} could not be opened.
        </p>
      )}
    </fieldset>
  )
}
