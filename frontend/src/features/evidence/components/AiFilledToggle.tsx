import { RobotIcon as Robot } from '@phosphor-icons/react'

interface Props {
  active: boolean
  /** Answers the AI filled in that nobody has kept or changed yet, in the whole project. */
  count: number
  onToggle: () => void
}

/** Narrows the item list to the answers the AI filled in and nobody has looked at. Display only. */
export default function AiFilledToggle({ active, count, onToggle }: Props) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={[
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
        active ? 'bg-blue-600 text-white ring-blue-600' : 'bg-blue-50 text-blue-700 ring-blue-100 hover:bg-blue-100',
      ].join(' ')}
    >
      <Robot size={12} weight="fill" aria-hidden="true" /> Filled in by AI: {count} to check
    </button>
  )
}
