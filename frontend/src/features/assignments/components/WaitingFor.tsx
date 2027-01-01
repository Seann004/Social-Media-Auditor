import { HourglassIcon as Hourglass } from '@phosphor-icons/react'

interface Props {
  /** Names of the auditors whose part is missing. */
  names: readonly string[]
  unassigned: number
}

const listed = (names: readonly string[]): string => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/** What a divided project still waits for before it goes to review. Nothing when it waits for nothing. */
export default function WaitingFor({ names, unassigned }: Props) {
  const parts = [
    ...(names.length > 0 ? [`Waiting for ${listed(names)}`] : []),
    ...(unassigned > 0 ? [`${unassigned} ${unassigned === 1 ? 'item has' : 'items have'} nobody assigned`] : []),
  ]
  if (parts.length === 0) return null
  return (
    <p className="flex items-start gap-1.5 mt-2 text-xs text-slate-500">
      <Hourglass size={13} className="shrink-0 mt-0.5 text-slate-400" /><span>{parts.join(' · ')}</span>
    </p>
  )
}
