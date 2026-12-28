import { useEffect, useId, useState } from 'react'
import { messageOf } from '../api'
import { FREQUENCY_LABEL } from '../format'
import type { Frequency } from '../types'
import { FOCUS } from './styles'

interface FrequencySelectProps {
  /** What the menu is for, as a screen reader says it. */
  label: string
  value: Frequency
  /** Why it cannot be changed now, or null. */
  disabledReason: string | null
  /** Saves the choice. The new value comes back through `value`. */
  onChange: (frequency: Frequency) => Promise<void>
}

/** How often a website is checked. A choice is saved at once. */
export default function FrequencySelect({ label, value, disabledReason, onChange }: FrequencySelectProps) {
  const errorId = useId()
  const [chosen, setChosen] = useState<Frequency | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => setChosen(null), [value])

  async function choose(frequency: Frequency) {
    setChosen(frequency)
    setSaving(true)
    setError(null)
    try {
      await onChange(frequency)
    } catch (err) {
      setChosen(null)
      setError(messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-w-0">
      <select aria-label={label} aria-describedby={error ? errorId : undefined} value={chosen ?? value} title={disabledReason ?? undefined}
        disabled={disabledReason !== null || saving} onChange={(e) => void choose(e.target.value as Frequency)}
        className={`max-w-full text-sm text-slate-800 bg-white border border-slate-200 rounded-lg pl-2 pr-1 py-1 hover:border-slate-300 disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`}>
        {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((key) => <option key={key} value={key}>{FREQUENCY_LABEL[key]}</option>)}
      </select>
      {error && <p id={errorId} role="alert" className="text-xs text-rose-700 mt-1 break-words">{error}</p>}
    </div>
  )
}
