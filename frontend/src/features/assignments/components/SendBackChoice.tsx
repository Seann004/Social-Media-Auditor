import type { User } from '../../../types'

interface Props {
  auditors: readonly User[]
  chosen: ReadonlySet<string>
  onChange: (chosen: ReadonlySet<string>) => void
}

/** Whose part opens again when the head auditor rejects the audit. */
export default function SendBackChoice({ auditors, chosen, onChange }: Props) {
  const toggle = (userId: string): void => onChange(new Set(chosen.has(userId) ? [...chosen].filter((id) => id !== userId) : [...chosen, userId]))
  return (
    <fieldset className="mt-4">
      <legend className="text-sm font-semibold text-slate-700">If you reject, whose part goes back?</legend>
      <p className="mt-0.5 text-xs text-slate-500">Only their answers open again. The other parts stay submitted.</p>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
        {auditors.map((a) => (
          <label key={a.id} className="flex items-center gap-2 py-1.5 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={chosen.has(a.id)} onChange={() => toggle(a.id)}
              className="w-4 h-4 accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" />
            {a.name}
          </label>
        ))}
      </div>
      {chosen.size === 0 && <p className="mt-1 text-xs text-amber-700">Choose at least one auditor to reject.</p>}
    </fieldset>
  )
}
