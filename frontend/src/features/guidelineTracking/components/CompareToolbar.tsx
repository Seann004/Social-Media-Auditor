import { ArrowRightIcon, MagnifyingGlassMinusIcon, MagnifyingGlassPlusIcon } from '@phosphor-icons/react'
import { shownDate, versionTitle } from '../format'
import type { GuidelineVersion } from '../types'
import { FOCUS, ICON_BUTTON } from './styles'

const ZOOMS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]

/** How the two versions are shown: lined up in rows, or as whole pages side by side. */
export type View = 'rows' | 'pages'

const VIEWS: readonly (readonly [View, string])[] = [['rows', 'Lined up'], ['pages', 'Whole pages']]

interface CompareToolbarProps {
  /** Newest first. */
  versions: readonly GuidelineVersion[]
  from: string
  to: string
  onPick: (a: string, b: string) => void
  isSynced: boolean
  onSync: (isSynced: boolean) => void
  zoom: number
  onZoom: (zoom: number) => void
  view: View
  /** Given when the comparison can be shown lined up. */
  onView?: (view: View) => void
}

interface PickerProps {
  label: string
  value: string
  other: string
  versions: readonly GuidelineVersion[]
  onChange: (id: string) => void
}

function Picker({ label, value, other, versions, onChange }: PickerProps) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
      className={`min-w-0 flex-1 md:flex-none md:max-w-[16rem] text-sm text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-300 ${FOCUS}`}>
      {versions.map((v) => <option key={v.id} value={v.id} disabled={v.id === other}>{versionTitle(v)} ({shownDate(v.createdAt)})</option>)}
    </select>
  )
}

export default function CompareToolbar({ versions, from, to, onPick, isSynced, onSync, zoom, onZoom, view, onView }: CompareToolbarProps) {
  const at = ZOOMS.indexOf(zoom)
  return (
    <div className="contents lg:flex lg:flex-wrap lg:items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-2 w-full md:w-auto">
        <Picker label="Older version" value={from} other={to} versions={versions} onChange={(id) => onPick(id, to)} />
        <ArrowRightIcon size={15} className="text-slate-400 shrink-0" aria-hidden />
        <Picker label="Newer version" value={to} other={from} versions={versions} onChange={(id) => onPick(from, id)} />
      </div>
      {onView && (
        <div role="group" aria-label="How to show the versions" className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-white p-0.5">
          {VIEWS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => onView(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${FOCUS} ${view === key ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-slate-800'}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      {view === 'pages' && (
        <label className="hidden md:flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
          <input type="checkbox" checked={isSynced} onChange={(e) => onSync(e.target.checked)} className="accent-blue-600 w-4 h-4" />Scroll together
        </label>
      )}
      <div className="flex items-center gap-0.5">
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={at <= 0} onClick={() => onZoom(ZOOMS[at - 1])} className={ICON_BUTTON}><MagnifyingGlassMinusIcon size={17} /></button>
        <span className="text-xs text-slate-600 tabular-nums w-11 text-center">{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={at >= ZOOMS.length - 1} onClick={() => onZoom(ZOOMS[at + 1])} className={ICON_BUTTON}><MagnifyingGlassPlusIcon size={17} /></button>
      </div>
    </div>
  )
}
