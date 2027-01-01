import { useId, useState } from 'react'
import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { MAX_NOTE } from '../types'

interface Props {
  /** The note of a question already marked to send back. */
  marked: string | undefined
  onMark: (note: string) => void
  onUnmark: () => void
}

/** Marks one question to send back to the auditors who answered it, with a note they will read on it. */
export default function SendBackForm({ marked, onMark, onUnmark }: Props) {
  const id = useId()
  const [writing, setWriting] = useState(false)
  const [note, setNote] = useState('')
  const length = note.trim().length
  const tooLong = note.length > MAX_NOTE

  if (marked !== undefined) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-sm text-amber-800 break-words max-w-[75ch]">Will be sent back: {marked}</p>
        <Button variant="ghost" size="xs" onClick={onUnmark}>Remove</Button>
      </div>
    )
  }
  if (!writing) {
    return (
      <Button variant="ghost" size="xs" className="mt-2" onClick={() => setWriting(true)}>
        <ArrowBendUpLeft size={13} weight="bold" /> Send back to the auditor
      </Button>
    )
  }
  return (
    <div className="mt-3 max-w-2xl">
      <textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Note for the auditor" autoFocus
        placeholder="What should the auditor look at again?"
        className="w-full text-sm text-slate-700 placeholder:text-slate-500 bg-white border border-amber-300 rounded-lg px-3 py-2 resize-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" />
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" disabled={length === 0 || tooLong} onClick={() => { onMark(note.trim()); setWriting(false); setNote('') }}>Add to send-back</Button>
        <Button variant="ghost" size="sm" onClick={() => { setWriting(false); setNote('') }}>Cancel</Button>
        <span className={`ml-auto text-xs tabular-nums ${tooLong ? 'text-rose-600' : 'text-slate-500'}`}>{note.length}/{MAX_NOTE}</span>
      </div>
    </div>
  )
}
