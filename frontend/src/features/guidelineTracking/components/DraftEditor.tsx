import { ArrowUUpLeftIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { ChecklistDraft, DraftStatus, VersionQuestion } from '../types'
import { BADGE, CARD, ICON_BUTTON } from './styles'

const STATUS_BADGE: Readonly<Record<Exclude<DraftStatus, 'same'> | 'removed', { label: string; tone: string }>> = {
  edited: { label: 'Edited', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  added: { label: 'New', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  removed: { label: 'Removed', tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
}

interface DraftEditorProps {
  draft: ChecklistDraft
  busy: boolean
  onAdd: () => void
  onEdit: (item: VersionQuestion) => void
  onRemove: (item: VersionQuestion) => void
  onBringBack: (item: VersionQuestion) => void
}

type Row = { item: VersionQuestion; status: DraftStatus | 'removed' }

/** The draft's questions by category, in the library's order, with the removed ones shown where they were. */
function groups({ items, removed, categories }: ChecklistDraft): [string, Row[]][] {
  const rows: Row[] = [...items.map(({ status, ...item }) => ({ item, status })), ...removed.map((item) => ({ item, status: 'removed' as const }))]
  const order = [...new Set([...categories, ...rows.map((r) => r.item.category)])]
  return order.map((c) => [c, rows.filter((r) => r.item.category === c)] as [string, Row[]]).filter(([, list]) => list.length > 0)
}

export default function DraftEditor({ draft, busy, onAdd, onEdit, onRemove, onBringBack }: DraftEditorProps) {
  return (
    <section aria-labelledby="draft-title" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 md:px-6 py-4 border-b border-slate-100">
        <div className="min-w-0">
          <h2 id="draft-title" className="text-base font-semibold text-slate-900">Edit the checklist</h2>
          <p className="text-xs text-slate-500 mt-0.5">Changes stay in a draft until you save them as v{draft.next}. Running audits keep their own copy.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={onAdd} disabled={busy}><PlusIcon size={14} aria-hidden />Add question</Button>
      </div>
      {groups(draft).map(([category, rows]) => (
        <section key={category} aria-label={category} className="border-b border-slate-100 last:border-b-0">
          <h3 className="px-5 md:px-6 pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{category}</h3>
          <ul className="divide-y divide-slate-50">
            {rows.map(({ item, status }) => (
              <li key={item.itemId} aria-label={item.itemDescription} className="px-5 md:px-6 py-3 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className={`text-sm break-words ${status === 'removed' ? 'text-slate-400' : 'text-slate-800'}`}>
                    {status === 'removed' ? <s>{item.itemDescription}</s> : item.itemDescription}
                  </p>
                  <p className="flex flex-wrap items-center gap-1.5 text-2xs text-slate-500 mt-1">
                    <span className="capitalize">{item.severity}</span>
                    {item.reference && <><span aria-hidden>·</span><span>{item.reference}</span></>}
                    {status !== 'same' && <span className={`${BADGE} ${STATUS_BADGE[status].tone}`}>{STATUS_BADGE[status].label}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {status === 'removed' ? (
                    <Button variant="ghost" size="xs" onClick={() => onBringBack(item)} disabled={busy}><ArrowUUpLeftIcon size={13} aria-hidden />Bring back</Button>
                  ) : (
                    <>
                      <button type="button" onClick={() => onEdit(item)} disabled={busy} aria-label="Edit" title="Edit" className={ICON_BUTTON}><PencilSimpleIcon size={15} /></button>
                      <button type="button" onClick={() => onRemove(item)} disabled={busy} aria-label="Remove" title="Remove" className={`${ICON_BUTTON} hover:!text-rose-600 hover:!bg-rose-50`}><TrashIcon size={15} /></button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  )
}
