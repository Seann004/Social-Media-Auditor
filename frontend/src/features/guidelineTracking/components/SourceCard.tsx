import type { ReactNode } from 'react'
import { ArrowSquareOutIcon, ArrowsClockwiseIcon, GlobeIcon, LinkSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { checkTone, FREQUENCY_LABEL, shownTime, WAIT_FOR_CHECK } from '../format'
import type { Frequency, GuidelineSource } from '../types'
import FrequencySelect from './FrequencySelect'
import { BADGE, CARD, FOCUS } from './styles'

interface SourceCardProps {
  source: GuidelineSource | null
  /** Who publishes it, when this app knows its official address. */
  publisher?: string
  isAdmin: boolean
  checking: boolean
  /** While something else on the page is at work. */
  disabled: boolean
  onCheck: () => void
  onFrequency: (frequency: Frequency) => Promise<void>
  onSetUp: () => void
  onStop: () => void
  /** Given when this guideline has no questions: an admin can link it to a library checklist. */
  onLink?: () => void
  /** The PDFs that checks found, below the settings. */
  children?: ReactNode
}

const WAIT_FOR_SAVE = 'Wait until the change is saved'

const isDue = (source: GuidelineSource): boolean => source.nextCheckAt !== null && new Date(source.nextCheckAt).getTime() <= Date.now()

function nextCheckText(source: GuidelineSource): string {
  if (source.nextCheckAt === null) return 'Only when an admin checks'
  return isDue(source) ? 'Within a few minutes' : shownTime(source.nextCheckAt)
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs text-slate-500">{name}</dt>
      <dd className="text-sm text-slate-800 tabular-nums break-words">{children}</dd>
    </div>
  )
}

/** Where the official document is, how often it is checked, and how the last check went. */
export default function SourceCard({ source, publisher, isAdmin, checking, disabled, onCheck, onFrequency, onSetUp, onStop, onLink, children }: SourceCardProps) {
  return (
    <section aria-labelledby="source-title" className={`${CARD} p-5 md:p-6`}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 id="source-title" className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <GlobeIcon size={18} className="text-blue-600" aria-hidden />Tracking settings
        </h2>
        {isAdmin && (onLink || source) && (
          <div className="flex flex-wrap items-center gap-2">
            {onLink && (
              <Button variant="ghost" size="xs" onClick={onLink} disabled={disabled}>
                <LinkSimpleIcon size={14} aria-hidden />Link to a library checklist
              </Button>
            )}
            {source && (
              <>
                <Button variant="ghost" size="xs" onClick={onStop} disabled={disabled}>Stop tracking</Button>
                <Button variant="secondary" size="xs" onClick={onSetUp} disabled={disabled}>Change website</Button>
                <Button size="xs" onClick={onCheck} disabled={disabled}>
                  <ArrowsClockwiseIcon size={14} weight="bold" className={checking ? 'animate-spin' : ''} aria-hidden />
                  {checking ? 'Checking…' : 'Check now'}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {source ? <Tracked source={source} isAdmin={isAdmin} waitFor={checking ? WAIT_FOR_CHECK : disabled ? WAIT_FOR_SAVE : null} onFrequency={onFrequency} /> : <Untracked publisher={publisher} isAdmin={isAdmin} onSetUp={onSetUp} />}
      {source && children}
    </section>
  )
}

function Tracked({ source, isAdmin, waitFor, onFrequency }: { source: GuidelineSource; waitFor: string | null } & Pick<SourceCardProps, 'isAdmin' | 'onFrequency'>) {
  return (
    <>
      <a href={source.url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 max-w-full text-sm font-medium text-blue-600 hover:text-blue-700 rounded-md ${FOCUS}`}>
        <span className="truncate">{source.url}</span><ArrowSquareOutIcon size={14} className="shrink-0" aria-label="opens in a new tab" />
      </a>
      <dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-6 gap-y-3 mt-4">
        <Fact name="Document">{source.mode === 'link' ? source.documentLabel : source.mode === 'page' ? 'The text of this page' : 'The PDF at this address'}</Fact>
        <Fact name="Checked">
          {isAdmin
            ? <FrequencySelect label="How often it is checked" value={source.frequency} disabledReason={waitFor} onChange={onFrequency} />
            : FREQUENCY_LABEL[source.frequency]}
        </Fact>
        <Fact name="Last check">{source.lastCheckedAt ? shownTime(source.lastCheckedAt) : 'Not yet'}</Fact>
        <Fact name="Next check">{nextCheckText(source)}</Fact>
      </dl>
      {source.lastStatus && (
        <div className="flex flex-wrap items-baseline gap-2 mt-4 pt-4 border-t border-slate-100 text-sm text-slate-600">
          <span className={`${BADGE} ${checkTone(source.lastStatus).badge}`}>{checkTone(source.lastStatus).label}</span>
          <span className="min-w-0 break-words">{source.lastDetail}</span>
        </div>
      )}
    </>
  )
}

function Untracked({ publisher, isAdmin, onSetUp }: Pick<SourceCardProps, 'publisher' | 'isAdmin' | 'onSetUp'>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <p className="text-sm text-slate-600 max-w-2xl">
        {isAdmin
          ? 'Give the web address where the regulator publishes this guideline. It is checked on a schedule. Every new PDF is listed here, and an admin chooses which one is the new version.'
          : 'No web address is tracked for this guideline. An admin can add one.'}
        {isAdmin && publisher && ` ${publisher} publishes it: the official address is filled in for you.`}
      </p>
      {isAdmin && <Button size="sm" onClick={onSetUp}>Track a web address</Button>}
    </div>
  )
}
