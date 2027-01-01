import { useId, useState } from 'react'
import Button from '../../../components/ui/Button'
import { CHECKLIST_STATUS_COLOR } from '../../../lib/statusColors'
import type { ChecklistItemStatus } from '../../../types'
import type { ItemToSettle } from '../finalAnswers'
import FinalAnswerForm from './FinalAnswerForm'
import SendBackForm from '../../sendBack/components/SendBackForm'

/** Marking questions to send back to the auditors who answered them. */
export interface SendBackMarks {
  noteOf: (itemId: string) => string | undefined
  onMark: (itemId: string, note: string) => void
  onUnmark: (itemId: string) => void
}

interface Props {
  open: readonly ItemToSettle[]
  settled: readonly ItemToSettle[]
  /** An approved audit can't change any more. */
  isApproved: boolean
  nameOf: (userId: string) => string
  onResolve: (itemId: string, status: ChecklistItemStatus, note: string) => Promise<void>
  /** Left out: questions can't be sent back from here. */
  sendBack?: SendBackMarks
}

const labelOf = (status: ChecklistItemStatus): string => CHECKLIST_STATUS_COLOR[status].label

function ItemText({ item }: Pick<ItemToSettle, 'item'>) {
  return (
    <p className="text-sm text-slate-700 leading-relaxed">
      {item.itemCode && <span className="font-mono text-xs text-slate-500 mr-2">{item.itemCode}</span>}<span>{item.text}</span>
    </p>
  )
}

function Answers({ answers, nameOf }: Pick<ItemToSettle, 'answers'> & Pick<Props, 'nameOf'>) {
  return (
    <ul className="mt-2 space-y-2">
      {answers.map((r) => (
        <li key={r.auditorId}>
          <p className="text-xs font-medium text-slate-600">{r.filledByAi ? 'Filled in by AI' : nameOf(r.auditorId)}: {labelOf(r.status)}</p>
          {r.findings?.trim() && <p className="mt-0.5 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words max-w-[75ch]">{r.findings}</p>}
        </li>
      ))}
    </ul>
  )
}

const LIST = 'bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200'
const HEADING = 'mb-2 text-sm font-semibold text-slate-700'

/** Where the head auditor settles what auditors answered differently or flagged. */
export default function FinalAnswers({ open, settled, isApproved, nameOf, onResolve, sendBack }: Props) {
  const id = useId()
  const [changing, setChanging] = useState<string | null>(null)
  return (
    <>
      {open.length > 0 && (
        <section aria-labelledby={`${id}-open`} className="mb-8">
          <h3 id={`${id}-open`} className={HEADING}>Needs your final answer ({open.length})</h3>
          <ul className={LIST}>
            {open.map(({ item, answers, earlier }) => (
              <li key={item.id} className="px-4 md:px-6 py-4">
                <ItemText item={item} />
                {earlier && <p className="mt-1 text-sm text-amber-700">An answer changed. Your earlier final answer was {labelOf(earlier.status)}.</p>}
                <Answers answers={answers} nameOf={nameOf} />
                {!isApproved && <FinalAnswerForm earlierNote={earlier?.notes ?? ''} onResolve={(status, note) => onResolve(item.id, status, note)} />}
                {!isApproved && sendBack && (
                  <SendBackForm marked={sendBack.noteOf(item.id)} onMark={(note) => sendBack.onMark(item.id, note)} onUnmark={() => sendBack.onUnmark(item.id)} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {settled.length > 0 && (
        <section aria-labelledby={`${id}-settled`} className="mb-8">
          <h3 id={`${id}-settled`} className={HEADING}>Your final answers ({settled.length})</h3>
          <ul className={LIST}>
            {settled.map(({ item, earlier }) => earlier && (
              <li key={item.id} className="px-4 md:px-6 py-4">
                <ItemText item={item} />
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-sm text-violet-700 break-words">{labelOf(earlier.status)}{earlier.notes ? `. ${earlier.notes}` : ''}</p>
                  {!isApproved && changing !== item.id && <Button variant="ghost" size="xs" onClick={() => setChanging(item.id)}>Change</Button>}
                </div>
                {!isApproved && changing === item.id && (
                  <FinalAnswerForm earlierNote={earlier.notes ?? ''} onResolve={(status, note) => onResolve(item.id, status, note)} onCancel={() => setChanging(null)} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
