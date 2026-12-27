import { useMemo } from 'react'
import { barColour, caretColour, markColour, marginBars, sentenceBoxes, wordBoxes, type Mark } from '../marks'
import type { Caret as Spot, HighlightRect, Side } from '../types'

interface PageMarksProps {
  marks: readonly Mark[]
  selectedId: number | null
  onSelect?: (changeId: number) => void
}

const percent = (fraction: number): string => `${fraction * 100}%`
const placed = (r: HighlightRect) => ({ left: percent(r.x), top: percent(r.y), width: percent(r.w), height: percent(r.h) })

/**
 * Everything drawn over one page: margin bars, changed words and gap marks. Its parent covers the whole page with it.
 * The same changes are buttons in the list, so here they are for the mouse only.
 */
export default function PageMarks({ marks, selectedId, onSelect }: PageMarksProps) {
  return (
    <>
      <MarginBars marks={marks} onSelect={onSelect} />
      {marks.map((mark) => <Highlight key={mark.changeId} mark={mark} isSelected={mark.changeId === selectedId} onSelect={onSelect} />)}
      {marks.flatMap((mark) => mark.carets.map((spot, i) => (
        <Caret key={`${mark.changeId} ${i}`} spot={spot} changeId={mark.changeId} isSelected={mark.changeId === selectedId} onSelect={onSelect} />
      )))}
    </>
  )
}

/**
 * Only the changed words are coloured, so that unchanged text stays plain. The rest of the sentence is outlined
 * while the change is picked, to show where it belongs.
 */
function Highlight({ mark, isSelected, onSelect }: { mark: Mark; isSelected: boolean; onSelect?: (changeId: number) => void }) {
  return (
    <div aria-hidden onClick={() => onSelect?.(mark.changeId)} data-change={mark.changeId} data-selected={isSelected || undefined}>
      {isSelected && sentenceBoxes(mark).map((r, i) => (
        <div key={`sentence ${i}`} data-sentence className="absolute rounded-[2px] ring-1 ring-blue-500 bg-blue-200/25 mix-blend-multiply" style={placed(r)} />
      ))}
      {wordBoxes(mark).map((r, i) => (
        <span key={i} className={`absolute cursor-pointer rounded-[2px] mix-blend-multiply ${markColour(mark)} ${isSelected ? 'ring-1 ring-blue-600' : ''}`} style={placed(r)} />
      ))}
    </div>
  )
}

/** A thin bar in the left margin beside every line with a change, to find the changes while scrolling. Wider to click than it looks. */
function MarginBars({ marks, onSelect }: { marks: readonly Mark[]; onSelect?: (changeId: number) => void }) {
  const bars = useMemo(() => marginBars(marks), [marks])
  return (
    <>
      {bars.map((bar, i) => (
        <div key={i} aria-hidden data-bar={bar.changeId} onClick={() => onSelect?.(bar.changeId)}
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
function Caret({ spot, changeId, isSelected, onSelect }: { spot: Spot; changeId: number; isSelected: boolean; onSelect?: (changeId: number) => void }) {
  const colour = caretColour(spot.side)
  return (
    <div aria-hidden title={MEANING[spot.side]} data-caret={changeId} data-selected={isSelected || undefined} onClick={() => onSelect?.(changeId)}
      className={`absolute w-3 -translate-x-1/2 flex flex-col items-center cursor-pointer rounded-sm ${isSelected ? 'bg-blue-200/60 ring-1 ring-blue-500' : ''}`}
      style={{ left: percent(spot.x), top: percent(spot.y), height: percent(spot.h) }}>
      <i className={`block w-2 h-[2px] shrink-0 rounded-full ${colour}`} />
      <i className={`block w-[2px] flex-1 ${colour}`} />
    </div>
  )
}
