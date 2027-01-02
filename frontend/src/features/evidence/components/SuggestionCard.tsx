import { useId, useState } from 'react'
import { CaretDownIcon as CaretDown, InfoIcon as Info, RobotIcon as Robot } from '@phosphor-icons/react'
import type { ChecklistItemStatus } from '../../../types'
import { CANNOT_SHOW_NOTE, cannotShowReason } from '../cannotShow'
import { isHttpUrl } from '../safeUrl'
import { RESULT_LABEL, suggestionState, toAnswerStatus, type CardState } from '../state'
import { FLAG_LABEL, type DecisionView, type ItemKindView, type QuoteView, type FlagType, type SuggestionView } from '../types'
import CodeFound from './CodeFound'
import ProvenanceBadge from './ProvenanceBadge'
import QuoteThumbnail from './QuoteThumbnail'
import ReplaySteps from './ReplaySteps'

export interface SuggestionCardProps {
  suggestion: SuggestionView
  decision: DecisionView | null
  currentStatus: ChecklistItemStatus | undefined
  /** A failed decision, in the server's words. */
  error?: string | null
  /** The AI's high-confidence kind of the item, to say when the suggestion's source can't show it. */
  kind?: ItemKindView
  /** The result run left the item unchecked: the card then says nothing about the source. */
  unchecked?: boolean
  /** The day the AI filled the answer in, while nobody has kept or changed it. */
  filledOn?: string | null
  /** Only the platform's own word can answer the item: an answer from the app then says so. */
  onlyWord?: boolean
}

const STATE_NOTE: Partial<Record<CardState, string>> = {
  agrees: 'Matches your answer',
  accepted: 'Matches your answer',
  disagrees: 'AI disagrees with your answer',
  new_differs: 'New suggestion differs from current answer',
}

/** A picture exists for a verified quote of a page with a highlight or a screenshot. A code piece never has one. */
function hasPicture(quote: QuoteView, isRepo: boolean): boolean {
  return !isRepo && quote.pageId !== null && quote.verified && (quote.hasHighlight || quote.pageHasScreenshot)
}

const SOURCE_LABEL: Readonly<Record<NonNullable<QuoteView['source']>, string>> = { screen: 'App screen', help: 'Help page', policy: 'Policy page' }
const SOURCE_CHIP = 'rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600'

function QuoteItem({ quote, isRepo }: { quote: QuoteView; isRepo: boolean }) {
  const label = quote.pageTitle?.trim() || quote.pageUrl || 'Page'
  const picture = hasPicture(quote, isRepo)
  return (
    <li className="space-y-1.5 py-2">
      <blockquote className="border-l-2 border-slate-200 pl-3 text-sm italic text-slate-600">&ldquo;{quote.quoteText}&rdquo;</blockquote>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {quote.source && <span className={SOURCE_CHIP}>{SOURCE_LABEL[quote.source]}</span>}
        {!quote.verified && <span className={SOURCE_CHIP}>Quote not found in the page</span>}
        {quote.pageUrl &&
          (isHttpUrl(quote.pageUrl) ? (
            <a
              href={quote.pageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded break-all text-blue-600 underline-offset-2 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {label}
            </a>
          ) : (
            <span className="break-all text-slate-500">{label}</span>
          ))}
        {picture && !quote.hasHighlight && <span className="text-slate-500">{quote.source ? 'Picture of the page. It may not show these words.' : 'Full page'}</span>}
      </div>
      {picture && <QuoteThumbnail quoteId={quote.id} />}
    </li>
  )
}

/** The commit comes with the suggestion listing; without it the note stays general. */
function commitNote(commitSha: string | null): string {
  return commitSha ? `Based on the code at commit ${commitSha.slice(0, 7)}, not on the live app.` : 'Based on code, not on the live app.'
}

interface ListedFlag {
  type: FlagType
  reason: string | null
}

/**
 * The flags worth listing: a flag whose reason only repeats the card's reason (a missing_evidence flag
 * carries the AI's own reason) keeps its label and drops the repeated words; one with neither is left out.
 */
function flagsToList(suggestion: SuggestionView): ListedFlag[] {
  const reason = suggestion.reason.trim()
  return suggestion.flags.flatMap((flag): ListedFlag[] => {
    const repeats = flag.reason.trim() === reason
    if (!repeats) return [{ type: flag.type, reason: flag.reason }]
    return FLAG_LABEL[flag.type] ? [{ type: flag.type, reason: null }] : []
  })
}

/** A calm note in the neutral hint style (as "Asked to look further"): the source was the wrong one, not a failure. */
function CannotShowNote({ reason }: { reason: string }) {
  return (
    <p data-tone="hint" className="flex items-start gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs text-sky-700">
      <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        <span className="font-medium">{CANNOT_SHOW_NOTE}</span> {reason}
      </span>
    </p>
  )
}

function DecisionNote({ decision }: { decision: DecisionView }) {
  if (decision.decision === 'accepted') return <p className="text-xs font-medium text-emerald-700">Accepted</p>
  return (
    <div className="text-xs">
      <p className="font-medium text-slate-700">Overridden to {RESULT_LABEL[decision.finalResult]}</p>
      {decision.overrideReason && <p className="text-slate-500">Reason: {decision.overrideReason}</p>}
    </div>
  )
}

/** What the AI says about an item, to read. The item's own answer buttons decide on it. */
export default function SuggestionCard({
  suggestion,
  decision,
  currentStatus,
  error,
  kind,
  unchecked = false,
  filledOn = null,
  onlyWord = false,
}: SuggestionCardProps) {
  const bodyId = useId()
  const [replaying, setReplaying] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const isRepo = suggestion.source === 'repo'
  const flags = flagsToList(suggestion)
  const cannotShow = cannotShowReason({ suggestion, kind, unchecked })
  const state = suggestionState({ suggestion, decision, currentStatus, isFilled: filledOn !== null })
  const suggested = suggestion.suggestedResult
  const decided = state === 'accepted' || state === 'overridden'
  const isFilled = state === 'filled'
  const isPlatformsWord = onlyWord && suggestion.source === 'app' && suggested !== null && suggestion.quotes.some((q) => q.source === 'help' || q.source === 'policy')
  const note = STATE_NOTE[state]
  // Once the answer matches, what the AI found is in Findings and the photos, so the card folds to one line.
  const isMatched = state === 'agrees' || state === 'accepted'
  const [choice, setChoice] = useState<{ isOpen: boolean; whenMatched: boolean } | null>(null)
  const isOpen = choice?.whenMatched === isMatched ? choice.isOpen : !isMatched

  return (
    <section aria-label="AI suggestion" className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-0.5">
          <Robot size={16} weight="fill" className="text-blue-600" aria-hidden="true" />
          {suggested !== null ? (
            <p className="text-sm text-slate-700">
              <span className="text-xs font-semibold uppercase tracking-widest text-slate-400">AI suggestion</span>{' '}
              <span className="font-semibold text-slate-900">{RESULT_LABEL[toAnswerStatus(suggested)]}</span>
            </p>
          ) : (
            <p className="text-sm font-medium text-slate-700">{suggestion.source === 'app' ? "Couldn't check" : 'The AI could not suggest an answer'}</p>
          )}
          {suggestion.flags.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
              <Robot size={12} weight="fill" aria-hidden="true" /> Needs human review
            </span>
          )}
          {isPlatformsWord && <span className={SOURCE_CHIP}>Stated by the platform</span>}
          {isFilled && <ProvenanceBadge decision={decision} currentStatus={currentStatus} filledOn={filledOn} />}
          {note && <span className="text-xs text-slate-500">{note}</span>}
        </div>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={isOpen ? bodyId : undefined}
          aria-label={`${isOpen ? 'Hide' : 'Show'} the AI suggestion`}
          onClick={() => setChoice({ isOpen: !isOpen, whenMatched: isMatched })}
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-xs font-medium text-slate-500 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <span className="hidden sm:inline">{isOpen ? 'Hide' : 'Show'}</span>
          <CaretDown size={14} weight="bold" aria-hidden="true" className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && (
        <div id={bodyId} className="space-y-2">
          {cannotShow && <CannotShowNote reason={cannotShow} />}

          <p className="text-sm text-slate-600">{suggestion.reason}</p>

          {flags.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-blue-700">
              {flags.map((flag, i) => (
                <li key={`${flag.type}-${i}`}>
                  {FLAG_LABEL[flag.type] ? <span className="mr-1.5 rounded bg-blue-100 px-1.5 py-0.5 font-medium">{FLAG_LABEL[flag.type]}</span> : null}
                  {flag.reason}
                </li>
              ))}
            </ul>
          )}

          {suggestion.quotes.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {suggestion.quotes.map((quote) => (
                <QuoteItem key={quote.id} quote={quote} isRepo={isRepo} />
              ))}
            </ul>
          )}

          {decided && decision && <DecisionNote decision={decision} />}

          {isRepo && <p className="text-xs text-slate-500">{commitNote(suggestion.commitSha)}</p>}

          {suggestion.source === 'app' && (
            <div>
              <button type="button" onClick={() => setReplaying(true)} className="rounded text-xs font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500">
                Replay steps
              </button>
            </div>
          )}
          {isRepo && suggestion.hasCode && (
            <div>
              <button
                type="button"
                aria-expanded={showCode}
                onClick={() => setShowCode((open) => !open)}
                className="rounded text-xs font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                Code found
              </button>
            </div>
          )}
          {isRepo && suggestion.hasCode && showCode && <CodeFound suggestionId={suggestion.id} />}
          {replaying && <ReplaySteps suggestionId={suggestion.id} onClose={() => setReplaying(false)} />}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-rose-600">
          {error}
        </p>
      )}
    </section>
  )
}
