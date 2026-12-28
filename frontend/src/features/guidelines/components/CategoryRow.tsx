import { motion, AnimatePresence } from 'framer-motion'
import { CaretDownIcon as CaretDown } from '@phosphor-icons/react'
import type { ChecklistItem } from '../../../types'
import { evidenceLabel } from '../evidenceSource'

export type ItemTab = 'help' | 'traceability'

interface Props {
  label: string
  /** The category's checks to list when the row is open. */
  items: readonly ChecklistItem[]
  open: boolean
  onToggle: () => void
  onOpenItem: (item: ChecklistItem, tab: ItemTab) => void
}

/** One category in the guideline library: a button with its check count, opening the list of its checks. */
export default function CategoryRow({ label, items, open, onToggle, onOpenItem }: Props) {
  return (
    <div className="border border-slate-100 rounded-lg overflow-hidden bg-white">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
      >
        <p className="flex-1 text-xs font-semibold text-slate-700">{label}</p>
        <div className="flex items-center gap-3">
          <span className="text-2xs text-slate-400 font-mono">
            {items.length} item{items.length !== 1 ? 's' : ''}
          </span>
          <motion.div
            animate={{ rotate: open ? 180 : 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 24 }}
          >
            <CaretDown size={12} className="text-slate-400" />
          </motion.div>
        </div>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 28 }}
            className="overflow-hidden"
          >
            <div className="divide-y divide-slate-50 border-t border-slate-100">
              {items.map((ci, itemIdx) => (
                <div key={ci.id} className="flex items-start gap-3 px-4 py-3 bg-slate-50/50">
                  <p className="flex-1 text-xs text-slate-700 leading-relaxed">
                    {ci.itemCode ? '' : `${itemIdx + 1}. `}{ci.text}
                  </p>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 ml-2">
                    {evidenceLabel(ci.evidenceSource) && (
                      <span className="text-2xs text-slate-500 bg-slate-100 border border-slate-200/60 px-2 py-0.5 rounded-md">
                        {evidenceLabel(ci.evidenceSource)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenItem(ci, 'help')}
                      className="text-2xs text-blue-600 bg-blue-50 border border-blue-100 hover:bg-blue-100 px-2 py-0.5 rounded-md transition-colors cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                    >
                      Help
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenItem(ci, 'traceability')}
                      className="text-2xs text-slate-500 bg-slate-100 hover:bg-slate-200 border border-slate-200/60 font-mono px-2 py-0.5 rounded-md transition-colors cursor-pointer shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                    >
                      {ci.reference || 'N/A'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
