import { CheckIcon, SpinnerIcon as Spinner, WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'

export type SaveState = 'saving' | 'saved' | 'error'

export default function SaveIndicator({ state }: { state?: SaveState }) {
  if (!state) return null
  if (state === 'saving') {
    return (
      <span className="flex items-center gap-1 text-2xs text-slate-400" role="status">
        <Spinner size={10} className="animate-spin" /> Saving…
      </span>
    )
  }
  if (state === 'saved') {
    return (
      <span className="flex items-center gap-1 text-2xs text-emerald-600" role="status">
        <CheckIcon size={10} weight="bold" /> Saved
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1 text-2xs text-rose-600" role="status">
      <WarningCircle size={10} weight="fill" /> Not saved
    </span>
  )
}
