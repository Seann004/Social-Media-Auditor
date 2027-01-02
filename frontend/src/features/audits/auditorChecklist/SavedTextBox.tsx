import { WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'
import SaveIndicator, { type SaveState } from '../components/SaveIndicator'

export interface SavedText {
  value: string
  state?: SaveState
  error?: string
  onChange: (value: string) => void
  onBlur: () => void
}

interface Props {
  id: string
  label: string
  placeholder: string
  text: SavedText
  isLocked: boolean
  /** A save of the item is under way: typing waits. */
  isBusy: boolean
  hint?: string
}

/** A text box that saves when the auditor leaves it, and says how that went. */
export default function SavedTextBox({ id, label, placeholder, text, isLocked, isBusy, hint }: Props) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-2xs font-semibold text-slate-400 uppercase tracking-widest">{label}</label>
        <SaveIndicator state={text.state} />
      </div>
      <textarea
        id={id}
        value={text.value}
        onChange={(e) => text.onChange(e.target.value)}
        onBlur={text.onBlur}
        readOnly={isLocked || isBusy}
        placeholder={placeholder}
        rows={2}
        className={`w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-700 placeholder:text-slate-300 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-blue-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${isLocked ? 'opacity-70' : ''}`}
      />
      {hint && <p className="mt-1 text-2xs text-slate-500">{hint}</p>}
      {text.error && (
        <p role="alert" className="mt-1 flex items-center gap-1.5 text-2xs text-rose-700">
          <WarningCircle size={12} weight="fill" className="shrink-0" /> {text.error}
        </p>
      )}
    </div>
  )
}
