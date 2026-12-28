import { ArrowsOutLineHorizontalIcon } from '@phosphor-icons/react'

/** With less than this share of the older text still in its place, lining the two up says little. */
export const REWRITTEN_BELOW = 0.6

export default function RewrittenNotice() {
  return (
    <p className="flex items-start gap-2 px-4 md:px-6 py-2.5 text-sm text-amber-900 bg-amber-50 border-b border-amber-200 shrink-0">
      <ArrowsOutLineHorizontalIcon size={18} className="text-amber-600 shrink-0 mt-px" aria-hidden />
      This guideline was largely rewritten. Both versions are shown whole, each in its own order. Point at a passage to find its match.
    </p>
  )
}
