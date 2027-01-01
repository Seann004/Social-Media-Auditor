import { useState } from 'react'
import { LinkSimpleIcon as LinkSimple } from '@phosphor-icons/react'
import type { LinkedItem } from '../linkedItems'
import { VISIBLE_LINKS, visibleLinks } from '../linkedItems'

const TAG = 'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
const MORE = `${TAG} border-slate-200 bg-white text-slate-500 hover:bg-slate-50`

/** The items an admin linked to this one. Each goes to its item. */
export default function LinkedItemTags({ links, onGoTo }: { links: readonly LinkedItem[]; onGoTo: (itemId: string) => void }) {
  const [showsAll, setShowsAll] = useState(false)
  if (links.length === 0) return null
  const { shown, hidden } = visibleLinks(links, showsAll)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((link) => {
        const isSame = link.relation === 'equivalent'
        return (
          <button
            key={link.itemId}
            type="button"
            onClick={() => onGoTo(link.itemId)}
            title={`Go to ${link.guidelineName} ${link.label}`}
            className={`${TAG} text-left ${isSame ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'}`}
          >
            <LinkSimple size={10} weight="bold" className="shrink-0" />
            {isSame ? 'Same requirement' : 'Partly overlaps'} · {link.guidelineName} {link.label}
          </button>
        )
      })}
      {hidden > 0 && <button type="button" onClick={() => setShowsAll(true)} className={MORE}>+{hidden} more</button>}
      {showsAll && links.length > VISIBLE_LINKS && <button type="button" onClick={() => setShowsAll(false)} className={MORE}>Show fewer</button>}
    </div>
  )
}
