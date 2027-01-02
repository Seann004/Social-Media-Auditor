import { useMemo } from 'react'
import { barColour, caretColour, markColour, marginBars, sentenceBoxes, wordBoxes, type Mark } from '../marks'
import type { Caret as Spot, HighlightRect, Side } from '../types'

interface PageMarksProps {
  marks: readonly Mark[]
  /** The change pointed at, or else the one picked. */
  activeId: number | null
  /** The one changed bit of it that is pointed at, or null for all of it. */
  activePart?: number | null
  onSelect?: (changeId: number, part?: number) => void
  /** The pointer is on this change, or on one changed bit of it, or on none any more. */
  onHover?: (changeId: number | null, part?: number) => void
}

type Pointing = Pick<PageMarksProps, 'onSelect' | 'onHover'>

/** What the mouse does on any sign of a change. */
export const pointing = (changeId: number, { onSelect, onHover }: Pointing, part?: number) => {
  const at: [number, number?] = part === undefined ? [changeId] : [changeId, part]
  return {
    'data-points': true,
    onClick: () => onSelect?.(...at),
    onMouseEnter: () => onHover?.(...at),
    onMouseLeave: () => onHover?.(null),
  }
}

const percent = (fraction: number): string => `${fraction * 100}%`
const placed = (r: HighlightRect) => ({ left: percent(r.x), top: percent(r.y), width: percent(r.w), height: percent(r.h) })

/**
 * Everything drawn over one page: margin bars, changed words and gap marks. Its parent covers the whole page with it.
 * The arrows above the documents step through the same changes, so here they are for the mouse only.
 */
export default function PageMarks({ marks, activeId, activePart = null, ...mouse }: PageMarksProps) {
  return (
    <>
      <MarginBars marks={marks} {...mouse} />
      {marks.map((mark) => <Highlight key={mark.changeId} mark={mark} isActive={mark.changeId === activeId} activePart={activePart} {...mouse} />)}
      {marks.flatMap((mark) => mark.carets.map((spot, i) => (
        <Caret key={`${mark.changeId} ${i}`} spot={spot} changeId={mark.changeId} isActive={mark.changeId === activeId && isLit(spot.part, activePart)} {...mouse} />
      )))}
    </>
  )
}

/** Words of an older server's answer have no number: they light up with their whole change. */
const isLit = (part: number | undefined, activePart: number | null): boolean => activePart === null || part === activePart

/**
 * Only the changed words are coloured, and only they can be pointed at: each lights up with its match in the other
 * document. The rest of the sentence is outlined while the whole change is active, as after a step with the arrows.
 */
function Highlight({ mark, isActive, activePart, ...mouse }: Pointing & { mark: Mark; isActive: boolean; activePart: number | null }) {
  return (
    <div aria-hidden data-change={mark.changeId} data-selected={isActive || undefined}>
      {sentenceBoxes(mark).map((r, i) => (
        <div key={`sentence ${i}`} data-sentence className={`absolute pointer-events-none rounded-[2px] ${isActive && activePart === null ? 'ring-1 ring-blue-500 bg-blue-200/25 mix-blend-multiply' : ''}`} style={placed(r)} />
      ))}
      {wordBoxes(mark).map((r, i) => (
        <span key={i} {...pointing(mark.changeId, mouse, r.part)} className={`absolute cursor-pointer rounded-[2px] mix-blend-multiply ${markColour(mark, r.strong)} ${isActive && isLit(r.part, activePart) ? 'ring-1 ring-blue-600' : ''}`} style={placed(r)} />
      ))}
    </div>
  )
}

/** A thin bar in the left margin beside every line with a change, to find the changes while scrolling. Wider to click than it looks. */
function MarginBars({ marks, ...mouse }: Pointing & { marks: readonly Mark[] }) {
  const bars = useMemo(() => marginBars(marks), [marks])
  return (
    <>
      {bars.map((bar, i) => (
        <div key={i} aria-hidden data-bar={bar.changeId} {...pointing(bar.changeId, mouse)}
          className="absolute left-[0.5%] w-[2.5%] min-w-2 flex justify-center cursor-pointer" style={{ top: percent(bar.y), height: percent(bar.h) }}>
          <i className={`block w-[3px] h-full rounded-full ${barColour(bar)}`} />
        </div>
      ))}
    </>
  )
}

const MEANING: Record<Side, string> = {
  before: 'Text was added here in the newer version',
  after: 'Text was removed here in the newer version',
}

/** Where words only the other document has belong: an upright line with a notch on top, wider to click than it looks. */
function Caret({ spot, changeId, isActive, ...mouse }: Pointing & { spot: Spot; changeId: number; isActive: boolean }) {
  const colour = caretColour(spot.side)
  return (
    <div aria-hidden title={MEANING[spot.side]} data-caret={changeId} data-selected={isActive || undefined} {...pointing(changeId, mouse, spot.part)}
      className={`absolute w-3 -translate-x-1/2 flex flex-col items-center cursor-pointer rounded-sm ${isActive ? 'bg-blue-200/60 ring-1 ring-blue-500' : ''}`}
      style={{ left: percent(spot.x), top: percent(spot.y), height: percent(spot.h) }}>
      <i className={`block w-2 h-[2px] shrink-0 rounded-full ${colour}`} />
      <i className={`block w-[2px] flex-1 ${colour}`} />
    </div>
  )
}
