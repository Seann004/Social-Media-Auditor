import type { ReactNode } from 'react'
import { ArrowRightIcon as ArrowRight, FlagIcon as Flag, ImageIcon as Image, WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { AuditResponse, ChecklistItem, ChecklistItemStatus } from '../../../types'
import { evidenceLabel } from '../../guidelines/evidenceSource'
import { ANSWER_BUTTONS } from '../answerButtons'
import { formatAnswerOptions } from '../answerOptions'
import NamedFindings from '../components/NamedFindings'
import type { LinkedItem } from '../linkedItems'
import ClauseAndHelp from './ClauseAndHelp'
import ItemPhotos, { type Photo } from './ItemPhotos'
import LinkedItemTags from './LinkedItemTags'
import SavedTextBox, { type SavedText } from './SavedTextBox'

const BADGE = 'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs font-medium'
const TOOL = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50'

export interface OpenItemProps {
  item: ChecklistItem
  /** This auditor's own answer. */
  status: ChecklistItemStatus
  /** Its answer counts: a flagged item still needs one. */
  isDone: boolean
  isLocked: boolean
  /** A save of this item is under way. */
  isBusy: boolean
  /** Every auditor's counted answer, already worded: shown when there is more than one. */
  answers: readonly { auditorId: string; text: string; isMine: boolean }[]
  auditorsDisagree: boolean
  /** Linked items answered differently, worded for the tooltip. Empty: none. */
  clashes: string
  finalAnswer: string | null
  links: readonly LinkedItem[]
  sentBackNote: ReactNode
  aiSuggestion: ReactNode
  earlierAnswer: ReactNode
  findings: SavedText
  /** The findings are this auditor's own typing, not another auditor's shown to them. */
  hasTypedFindings: boolean
  /** Set once everybody's findings are shown by name, in place of the box. */
  namedFindings: { answers: readonly AuditResponse[]; nameOf: (auditorId: string) => string } | null
  /** Only an item that already has a note has one. */
  note: SavedText | null
  photos: readonly Photo[]
  canRemovePhoto: (photo: Photo) => boolean
  /** What Next does: null when no other item is without an answer. */
  onNext: (() => void) | null
  onAnswer: (status: ChecklistItemStatus) => void
  onAddPhoto: () => void
  onViewPhoto: (photo: Photo) => void
  onRemovePhoto: (photo: Photo) => void
  onGoToItem: (itemId: string) => void
}

function AnswerButtons({ status, disabled, onAnswer }: { status: ChecklistItemStatus; disabled: boolean; onAnswer: OpenItemProps['onAnswer'] }) {
  return (
    <div role="group" aria-label="Your answer" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
      {ANSWER_BUTTONS.map(({ value, label, icon: Icon, active, inactive }) => {
        const isActive = status === value
        return (
          <button
            key={value}
            type="button"
            disabled={disabled}
            aria-pressed={isActive}
            onClick={() => onAnswer(value)}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ring-1 sm:gap-1.5 sm:px-2 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 ${isActive ? `${active} shadow-sm` : inactive}`}
          >
            <Icon size={15} weight={isActive ? 'fill' : 'regular'} className="shrink-0" /> {label}
          </button>
        )
      })}
    </div>
  )
}

/** What the item is: everything to read before answering. */
function About({ item, answers, auditorsDisagree, clashes, finalAnswer, links, onGoToItem }: OpenItemProps) {
  const extras = [formatAnswerOptions(item.answerOptions) && `Answers: ${formatAnswerOptions(item.answerOptions)}`, evidenceLabel(item.evidenceSource)].filter(Boolean)
  return (
    <>
      {item.itemName && <p className="break-words text-sm leading-relaxed text-slate-600">{item.text}</p>}
      <ClauseAndHelp item={item} />
      {extras.length > 0 && <p className="break-words text-2xs text-slate-500">{extras.join(' · ')}</p>}
      {(auditorsDisagree || clashes) && (
        <div className="flex flex-wrap gap-1.5">
          {auditorsDisagree && <span className={`${BADGE} border-amber-200 bg-amber-50 text-amber-700`}><Flag size={9} weight="fill" /> Auditors disagree</span>}
          {clashes && <span title={clashes} className={`${BADGE} border-amber-200 bg-amber-50 text-amber-700`}><WarningCircle size={9} weight="fill" /> Linked items disagree</span>}
        </div>
      )}
      <LinkedItemTags links={links} onGoTo={onGoToItem} />
      {answers.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {answers.map((a) => <span key={a.auditorId} className={`text-2xs ${a.isMine ? 'font-semibold text-slate-600' : 'text-slate-500'}`}>{a.text}</span>)}
        </div>
      )}
      {finalAnswer && <p className={`${BADGE} border-violet-200 bg-violet-50 text-violet-700`}>{finalAnswer}</p>}
    </>
  )
}

/** The one item being worked on: read it, see what the AI says, answer, write what was found, go on. */
export default function OpenItem(props: OpenItemProps) {
  const { item, status, isLocked, isBusy, findings, namedFindings, note, photos, onNext, onAnswer } = props
  const isAnswered = status !== 'not_started'
  const isFlagged = status === 'needs_review'
  const photoHint = isLocked ? 'Locked after submitting' : isAnswered ? undefined : 'Choose an answer first'
  return (
    <div className="mt-2 space-y-4 sm:pl-[30px]">
      <div className="space-y-2">
        <About {...props} />
        {props.sentBackNote}
      </div>
      {props.aiSuggestion}
      {props.earlierAnswer}
      <AnswerButtons status={status} disabled={isLocked || isBusy} onAnswer={onAnswer} />
      {namedFindings ? (
        <NamedFindings {...namedFindings} />
      ) : (
        <SavedTextBox
          id={`findings-${item.id}`}
          label="Findings"
          placeholder="Describe what you observed on the platform…"
          text={findings}
          isLocked={isLocked}
          isBusy={isBusy}
          hint={!isAnswered && !isLocked && props.hasTypedFindings ? 'Choose an answer to save this.' : undefined}
        />
      )}
      {note && <SavedTextBox id={`notes-${item.id}`} label="Notes" placeholder="Record evidence references or remediation notes…" text={note} isLocked={isLocked} isBusy={isBusy} />}
      <ItemPhotos photos={photos} canRemove={props.canRemovePhoto} onView={props.onViewPhoto} onRemove={props.onRemovePhoto} />
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={isLocked || isBusy || !isAnswered} title={photoHint} onClick={props.onAddPhoto}
          className={`${TOOL} text-slate-600 hover:bg-slate-100 focus-visible:outline-blue-600`}>
          <Image size={14} /> Add photo
        </button>
        <button type="button" disabled={isLocked || isBusy} aria-pressed={isFlagged} onClick={() => onAnswer('needs_review')}
          className={`${TOOL} focus-visible:outline-amber-600 ${isFlagged ? 'bg-amber-500 text-white' : 'text-slate-600 hover:bg-amber-50 hover:text-amber-700'}`}>
          <Flag size={14} weight={isFlagged ? 'fill' : 'regular'} /> Flag
        </button>
        <div className="ml-auto">
          {onNext
            ? <Button variant="secondary" size="sm" onClick={onNext}>Next <ArrowRight size={13} weight="bold" /></Button>
            : !isLocked && <p role="status" className="text-xs font-medium text-slate-500">{props.isDone ? 'Every item is answered.' : 'This is the last item without an answer.'}</p>}
        </div>
      </div>
    </div>
  )
}
