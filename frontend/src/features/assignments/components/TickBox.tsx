import { useEffect, useRef } from 'react'
import type { Tick } from '../sectionTicks'

interface Props {
  tick: Tick
  label: string
  disabled?: boolean
  onChange: (checked: boolean) => void
}

/** A checkbox that can be partly ticked. A click on a partly ticked one ticks it. */
export default function TickBox({ tick, label, disabled = false, onChange }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = tick === 'some'
  }, [tick])
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={tick === 'all'}
      disabled={disabled}
      onChange={() => onChange(tick !== 'all')}
      className="w-4 h-4 shrink-0 accent-blue-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
    />
  )
}
