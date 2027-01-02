import type { ReactNode } from 'react'
import type { ChecklistItem } from '../../../types'
import { ClauseTag, HelpButton } from '../components/ItemTags'
import SeverityBadge from '../components/SeverityBadge'
import ItemLine from './ItemLine'
import type { ListEntry } from './itemList'
import { groupBySection } from './itemList'

interface Props {
  entries: readonly ListEntry[]
  /** More than the chosen section is listed, so each group says which section it is. */
  showSections: boolean
  sectionTitle: (guidelineId: string, category: string) => string
  /** An item's place in its section, counted over the whole section. */
  positionOf: (itemId: string) => number
  openItemId: string | null
  highlightedItemId: string | null
  hasUnsavedText: (itemId: string) => boolean
  onToggle: (entry: ListEntry) => void
  rowRef: (itemId: string, el: HTMLDivElement | null) => void
  /** Opens an item's clause wording or its guidance. */
  onShowDetails: (item: ChecklistItem, tab: 'traceability' | 'help') => void
  renderOpenItem: (entry: ListEntry) => ReactNode
}

/** Above the open item's question: its number, clause and severity, with Help on the right. */
function OpenItemTags({ item, onShowDetails }: { item: ChecklistItem; onShowDetails: Props['onShowDetails'] }) {
  return (
    <div className="mb-1.5 flex items-start justify-between gap-3 sm:pl-[30px]">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {item.itemCode && <span className="font-mono text-2xs text-slate-400">{item.itemCode}</span>}
        <ClauseTag reference={item.reference} onClick={() => onShowDetails(item, 'traceability')} />
        <SeverityBadge severity={item.severity} />
      </div>
      <HelpButton onClick={() => onShowDetails(item, 'help')} />
    </div>
  )
}

/** The auditor's items, each on one line. At most one is open. */
export default function AuditorChecklist({ entries, showSections, sectionTitle, positionOf, openItemId, highlightedItemId, hasUnsavedText, onToggle, rowRef, onShowDetails, renderOpenItem }: Props) {
  return (
    <div className="space-y-6">
      {groupBySection(entries).map((group) => (
        <section key={group.key} aria-label={sectionTitle(group.guidelineId, group.category)}>
          {showSections && <p className="mb-2 break-words text-xs font-semibold text-slate-500">{sectionTitle(group.guidelineId, group.category)}</p>}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {group.entries.map((entry) => {
              const { id } = entry.item
              const isOpen = id === openItemId
              const panelId = `item-${id}`
              return (
                <div
                  key={id}
                  ref={(el) => rowRef(id, el)}
                  className={`scroll-my-4 transition-colors duration-700 ${isOpen ? 'max-sm:px-4 px-6 py-5' : ''} ${highlightedItemId === id ? 'bg-amber-50 ring-1 ring-inset ring-amber-200' : ''}`}
                >
                  {isOpen && <OpenItemTags item={entry.item} onShowDetails={onShowDetails} />}
                  <ItemLine entry={entry} position={positionOf(id)} isOpen={isOpen} panelId={panelId} hasUnsavedText={hasUnsavedText(id)} onToggle={() => onToggle(entry)} />
                  {isOpen && <div id={panelId}>{renderOpenItem(entry)}</div>}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
