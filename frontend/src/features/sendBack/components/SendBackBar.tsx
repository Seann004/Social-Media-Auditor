import { SpinnerIcon as Spinner, WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'

interface Props {
  count: number
  sending: boolean
  error: string | null
  onSend: () => void
  onClear: () => void
}

const questions = (n: number): string => `${n} ${n === 1 ? 'question' : 'questions'}`

/** Stays in view while questions are marked, and sends them all at once: one notice for each auditor. */
export default function SendBackBar({ count, sending, error, onSend, onClear }: Props) {
  if (count === 0) return null
  return (
    <div className="sticky bottom-0 z-10 -mx-4 md:mx-0 mt-4 px-4 md:px-5 py-3 bg-amber-50 border-t md:border border-amber-200 md:rounded-xl shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-sm text-amber-900 mr-auto">The auditors are told once, and can change their answers and submit again.</p>
        <Button variant="ghost" size="sm" disabled={sending} onClick={onClear}>Clear</Button>
        <Button variant="primary" size="sm" disabled={sending} onClick={onSend}>
          {sending ? <><Spinner size={14} className="animate-spin" /> Sending…</> : `Send back ${questions(count)}`}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-rose-600"><WarningCircle size={14} weight="fill" className="shrink-0" /> {error}</p>}
    </div>
  )
}
