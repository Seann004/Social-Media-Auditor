import { useEffect, useMemo, useState } from 'react'
import { PlusIcon as Plus } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { addManualLink, fetchGuidelineItems, type DbChecklistItem, type MappingRelation } from '../../../lib/db'

interface Guideline {
  id: string
  name: string
  shortName: string
}

interface Props {
  guidelines: Guideline[]
  onAdded: (created: boolean) => void
}

const fieldClass = 'text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-300'

const itemLabel = (item: DbChecklistItem) => {
  const code = item.itemCode || item.reference
  const text = item.itemDescription.length > 110 ? `${item.itemDescription.slice(0, 110)}…` : item.itemDescription
  return code ? `${code} · ${text}` : text
}

function ItemPicker({ side, guidelines, guidelineId, itemId, onGuideline, onItem }: {
  side: string
  guidelines: Guideline[]
  guidelineId: string
  itemId: string
  onGuideline: (id: string) => void
  onItem: (id: string) => void
}) {
  const [items, setItems] = useState<DbChecklistItem[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    setItems([])
    setSearch('')
    if (!guidelineId) return
    let stale = false
    setLoading(true)
    fetchGuidelineItems(guidelineId)
      .then((list) => { if (!stale) setItems(list) })
      .catch(() => { if (!stale) setItems([]) })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [guidelineId])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return items
    return items.filter((i) => `${i.itemCode ?? ''} ${i.reference ?? ''} ${i.itemDescription}`.toLowerCase().includes(q))
  }, [items, search])

  const id = `add-link-${side}`
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-2xs font-semibold uppercase tracking-wide text-slate-400 mb-1">{side} item</legend>
      <label htmlFor={`${id}-framework`} className="sr-only">{side} framework</label>
      <select id={`${id}-framework`} value={guidelineId} onChange={(e) => { onGuideline(e.target.value); onItem('') }} className={`${fieldClass} w-full`}>
        <option value="">Choose a framework…</option>
        {guidelines.map((g) => <option key={g.id} value={g.id}>{g.shortName || g.name}</option>)}
      </select>
      {guidelineId && (
        <>
          <label htmlFor={`${id}-search`} className="sr-only">Search {side.toLowerCase()} items</label>
          <input id={`${id}-search`} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by code or words" className={`${fieldClass} w-full`} />
          <label htmlFor={`${id}-item`} className="sr-only">{side} item</label>
          <select id={`${id}-item`} value={itemId} onChange={(e) => onItem(e.target.value)} disabled={loading} className={`${fieldClass} w-full`}>
            <option value="">{loading ? 'Loading items…' : `Choose an item (${shown.length})`}</option>
            {shown.map((i) => <option key={i.itemId} value={i.itemId}>{itemLabel(i)}</option>)}
          </select>
        </>
      )}
    </fieldset>
  )
}

/** Lets the admin link two items the AI did not link. The link is approved at once. */
export default function AddLinkPanel({ guidelines, onAdded }: Props) {
  const [open, setOpen] = useState(false)
  const [guidelineA, setGuidelineA] = useState('')
  const [guidelineB, setGuidelineB] = useState('')
  const [itemA, setItemA] = useState('')
  const [itemB, setItemB] = useState('')
  const [relation, setRelation] = useState<MappingRelation>('partial')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sameFramework = guidelineA !== '' && guidelineA === guidelineB
  const ready = itemA !== '' && itemB !== '' && !sameFramework

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const { created } = await addManualLink(itemA, itemB, relation, note)
      setItemA('')
      setItemB('')
      setNote('')
      onAdded(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the link.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px]">
          <p className="text-sm font-semibold text-slate-800">Add a link</p>
          <p className="text-xs text-slate-500">For a match the AI missed. It's approved straight away and isn't counted in the AI's precision.</p>
        </div>
        <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Plus size={13} weight="bold" />
          {open ? 'Close' : 'Add link'}
        </Button>
      </div>

      {open && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ItemPicker side="First" guidelines={guidelines} guidelineId={guidelineA} itemId={itemA} onGuideline={setGuidelineA} onItem={setItemA} />
            <ItemPicker side="Second" guidelines={guidelines} guidelineId={guidelineB} itemId={itemB} onGuideline={setGuidelineB} onItem={setItemB} />
          </div>
          {sameFramework && <p role="alert" className="text-xs text-amber-700">Pick items from two different frameworks.</p>}

          <div className="flex items-center gap-4 flex-wrap">
            <fieldset className="flex items-center gap-3">
              <legend className="sr-only">How they relate</legend>
              {(['equivalent', 'partial'] as const).map((r) => (
                <label key={r} className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input type="radio" name="add-link-relation" value={r} checked={relation === r} onChange={() => setRelation(r)} />
                  {r === 'equivalent' ? 'Same requirement' : 'Partly overlaps'}
                </label>
              ))}
            </fieldset>
            <label htmlFor="add-link-note" className="sr-only">Why they match (optional)</label>
            <input id="add-link-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Why they match (optional)" className={`${fieldClass} flex-1 min-w-[200px]`} />
            <Button variant="primary" size="sm" disabled={!ready || busy} onClick={save}>
              {busy ? 'Adding…' : 'Add link'}
            </Button>
          </div>
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        </div>
      )}
    </div>
  )
}
