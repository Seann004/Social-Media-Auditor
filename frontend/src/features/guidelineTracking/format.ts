import type { ChangeCounts, ChangePart, ChangeType, CheckStatus, Direction, Frequency, GuidelineVersion } from './types'

export const CHANGE_ORDER: readonly ChangeType[] = ['added', 'removed', 'modified', 'moved']

/** What each kind of change is called and the colours it has everywhere: the list, the filters and the pages. */
export const CHANGE_STYLE: Readonly<Record<ChangeType, { label: string; badge: string; dot: string }>> = {
  added: { label: 'Added', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  removed: { label: 'Removed', badge: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' },
  modified: { label: 'Reworded', badge: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  moved: { label: 'Moved', badge: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500' },
}

export const DIRECTION_ORDER: readonly Direction[] = ['stricter', 'looser', 'different', 'same']

/** What a change does to the rule. */
export const DIRECTION_STYLE: Readonly<Record<Direction, { label: string; badge: string; dot: string }>> = {
  stricter: { label: 'Stricter', badge: 'bg-orange-50 text-orange-800 ring-orange-200', dot: 'bg-orange-500' },
  looser: { label: 'Looser', badge: 'bg-sky-50 text-sky-800 ring-sky-200', dot: 'bg-sky-500' },
  different: { label: 'Different', badge: 'bg-slate-100 text-slate-700 ring-slate-300', dot: 'bg-slate-500' },
  same: { label: 'Same meaning', badge: 'bg-white text-slate-600 ring-slate-200', dot: 'bg-slate-300' },
}

const CHECK_TONE: Readonly<Record<CheckStatus, { label: string; badge: string }>> = {
  first_version: { label: 'First version', badge: 'bg-blue-50 text-blue-700 ring-blue-200' },
  new_version: { label: 'New version', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  unchanged: { label: 'No change', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  failed: { label: 'Could not check', badge: 'bg-rose-50 text-rose-700 ring-rose-200' },
}

export const checkTone = (status: CheckStatus) => CHECK_TONE[status]

export const FREQUENCY_LABEL: Readonly<Record<Frequency, string>> = {
  daily: 'Every day',
  weekly: 'Every week',
  monthly: 'Every month',
  manual: 'Only when I check',
}

export function changeSummary(counts: ChangeCounts): string {
  const said = CHANGE_ORDER.filter((type) => counts[type] > 0).map((type) => `${counts[type]} ${CHANGE_STYLE[type].label.toLowerCase()}`)
  return said.length > 0 ? said.join(' · ') : 'No wording changed'
}

/** How a version came here. */
export function originText({ origin, archivedAt }: Pick<GuidelineVersion, 'origin' | 'archivedAt'>): string {
  if (origin === 'website') return 'Found on the website'
  if (origin === 'upload') return 'Uploaded'
  return archivedAt ? `Internet Archive copy of ${shownDate(archivedAt)}` : 'From the Internet Archive'
}

export const versionTitle = ({ versionNo, label }: Pick<GuidelineVersion, 'versionNo' | 'label'>): string =>
  label ? `Version ${versionNo} · ${label}` : `Version ${versionNo}`

const KB = 1024
export const fileSize = (bytes: number): string =>
  bytes < KB * KB ? `${Math.max(1, Math.round(bytes / KB))} KB` : `${(bytes / KB / KB).toFixed(1)} MB`

export const shownDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export const shownTime = (iso: string): string =>
  `${shownDate(iso)}, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`

/** Unchanged words kept on each side of a change. */
const KEPT_WORDS = 10

/** Shortens long unchanged text, so that a change of two words in a long sentence is easy to find. */
export function shortParts(parts: readonly ChangePart[]): ChangePart[] {
  return parts.map((part, i) => {
    const words = part.text.split(' ')
    const [isFirst, isLast] = [i === 0, i === parts.length - 1]
    const limit = isFirst || isLast ? KEPT_WORDS : KEPT_WORDS * 2
    if (part.op !== 'same' || parts.length === 1 || words.length <= limit + 2) return part
    const start = isFirst ? '' : `${words.slice(0, KEPT_WORDS).join(' ')} `
    const end = isLast ? '' : ` ${words.slice(-KEPT_WORDS).join(' ')}`
    return { op: 'same', text: `${start}…${end}` }
  })
}

/** "1 added, 2 edited": the counts that are not zero. */
export function questionChanges({ added, edited, removed }: { added: number; edited: number; removed: number }): string {
  const said = [[added, 'added'], [edited, 'edited'], [removed, 'removed']].flatMap(([n, word]) => (n ? [`${n} ${word}`] : []))
  return said.length > 0 ? said.join(', ') : 'No changes'
}
