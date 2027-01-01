import { useId, useState } from 'react'
import type { User } from '../../../types'
import type { WorkDraft } from '../sectionTicks'
import type { WorkItem } from '../types'
import SectionRow from './SectionRow'

interface Props {
  name: string
  items: readonly WorkItem[]
  auditors: readonly User[]
  draft: WorkDraft
  locked: boolean
  onChange: (edit: (draft: WorkDraft) => WorkDraft) => void
}

/** The sections of a guideline, in the order in which their first items come. */
const sectionsOf = (items: readonly WorkItem[]): [string, WorkItem[]][] =>
  [...new Set(items.map((i) => i.category))].map((category) => [category, items.filter((i) => i.category === category)])

export default function GuidelineBlock({ name, items, auditors, draft, locked, onChange }: Props) {
  const headingId = useId()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (section: string): void => setOpen((prev) => new Set(prev.has(section) ? [...prev].filter((s) => s !== section) : [...prev, section]))
  return (
    <section aria-labelledby={headingId} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="flex items-end gap-4 px-4 md:px-6 py-3 border-b border-slate-200 bg-slate-50">
        <h3 id={headingId} className="flex-1 min-w-0 text-sm font-semibold text-slate-800">{name}</h3>
        <div className="hidden md:flex shrink-0" aria-hidden="true">
          {auditors.map((a) => <span key={a.id} title={a.name} className="w-24 px-1 text-center text-xs font-medium text-slate-500 line-clamp-2 break-words">{a.name}</span>)}
          <span className="w-36" />
        </div>
      </div>
      <ul className="divide-y divide-slate-100">
        {sectionsOf(items).map(([section, sectionItems]) => (
          <SectionRow key={section} name={section} items={sectionItems} auditors={auditors} draft={draft} locked={locked}
            isOpen={open.has(section)} onToggle={() => toggle(section)} onChange={onChange} />
        ))}
      </ul>
    </section>
  )
}
