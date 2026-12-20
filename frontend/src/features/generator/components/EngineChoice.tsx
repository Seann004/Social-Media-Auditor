import { LightningIcon as Lightning, FileTextIcon as FileText } from '@phosphor-icons/react'

export type Engine = 'quick' | 'full'

interface EngineChoiceProps {
  value: Engine
  onChange: (value: Engine) => void
  fullAvailable: boolean
  disabled?: boolean
}

interface CardProps {
  engine: Engine
  title: string
  model: string
  detail: string
  icon: React.ReactNode
  checked: boolean
  disabled: boolean
  note?: string
  onPick: () => void
}

function EngineCard({ engine, title, model, detail, icon, checked, disabled, note, onPick }: CardProps) {
  return (
    <label
      className={`flex gap-3 rounded-xl border p-3.5 transition-colors ${
        disabled ? 'cursor-not-allowed border-slate-100 bg-slate-50 opacity-60' : 'cursor-pointer'
      } ${checked ? 'border-blue-600 bg-blue-50/50' : disabled ? '' : 'border-slate-200 bg-white hover:border-slate-300'}`}
    >
      <input
        type="radio"
        name="ai-engine"
        value={engine}
        checked={checked}
        disabled={disabled}
        onChange={onPick}
        className="mt-1 h-4 w-4 shrink-0 accent-blue-600"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
          {icon}
          {title}
        </span>
        <span className="mt-0.5 block text-xs font-medium text-slate-500">{model}</span>
        <span className="mt-1 block text-xs text-slate-400">{detail}</span>
        {note && <span className="mt-1.5 block text-xs font-medium text-slate-500">{note}</span>}
      </span>
    </label>
  )
}

/** The two ways to turn a PDF into a checklist: a quick Groq draft, or Claude reading the whole document. */
export default function EngineChoice({ value, onChange, fullAvailable, disabled = false }: EngineChoiceProps) {
  return (
    <div role="radiogroup" aria-label="AI engine" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <EngineCard
        engine="quick"
        title="Quick draft"
        model="Groq · free"
        detail="Reads about 100,000 characters · up to 12 items"
        icon={<Lightning size={14} className="text-slate-500" />}
        checked={value === 'quick'}
        disabled={disabled}
        onPick={() => onChange('quick')}
      />
      <EngineCard
        engine="full"
        title="Full document"
        model="Claude Sonnet 5.5"
        detail="Reads the whole PDF · every requirement"
        icon={<FileText size={14} className="text-blue-600" />}
        checked={value === 'full'}
        disabled={disabled || !fullAvailable}
        note={fullAvailable ? undefined : 'Claude is not set up on the server.'}
        onPick={() => onChange('full')}
      />
    </div>
  )
}
