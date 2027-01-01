import type { ChangeCounts, ChangeType, CheckStatus, FoundPdf, Frequency, GuidelineVersion } from './types'

export const CHANGE_ORDER: readonly ChangeType[] = ['added', 'removed', 'modified', 'moved']

/** What each kind of change is called and the colours it has everywhere: the list, the filters and the pages. */
export const CHANGE_STYLE: Readonly<Record<ChangeType, { label: string; badge: string; dot: string }>> = {
  added: { label: 'Added', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  removed: { label: 'Removed', badge: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' },
  modified: { label: 'Reworded', badge: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  moved: { label: 'Moved', badge: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500' },
}

const CHECK_TONE: Readonly<Record<CheckStatus, { label: string; badge: string }>> = {
  first_version: { label: 'First version', badge: 'bg-blue-50 text-blue-700 ring-blue-200' },
  new_version: { label: 'New version', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  unchanged: { label: 'No new version', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  failed: { label: 'Could not check', badge: 'bg-rose-50 text-rose-700 ring-rose-200' },
}

export const checkTone = (status: CheckStatus) => CHECK_TONE[status]

export const FREQUENCY_LABEL: Readonly<Record<Frequency, string>> = {
  daily: 'Every day',
  weekly: 'Every week',
  monthly: 'Every month',
  manual: 'Only when I check',
}

const FOUND_FLAG: Readonly<Record<NonNullable<FoundPdf['flag']>, { label: string; badge: string }>> = {
  likely: { label: 'Likely a new version', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  older: { label: 'Maybe an older edition', badge: 'bg-blue-50 text-blue-700 ring-blue-200' },
  part: { label: 'Part of a bigger file', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  unsure: { label: 'Not sure', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  different: { label: 'Different document', badge: 'bg-slate-50 text-slate-600 ring-slate-200' },
}

/** As on the server: an unsure PDF with so little of the text, and mostly new text, is only listed because its name fits a newer edition. */
const isRewritten = ({ flag, share, backShare }: Pick<FoundPdf, 'flag' | 'share' | 'backShare'>): boolean => flag === 'unsure' && (share ?? 0) < 0.15 && (backShare ?? 0) < 0.5

/** What a found PDF seems to be. */
export function foundTone({ flag, problem, share, backShare }: Pick<FoundPdf, 'flag' | 'problem' | 'share' | 'backShare'>): { label: string; badge: string } {
  if (isRewritten({ flag, share, backShare })) return { ...FOUND_FLAG.unsure, label: 'Maybe a rewritten version' }
  if (flag) return FOUND_FLAG[flag]
  return problem ? { label: 'Could not be read', badge: 'bg-rose-50 text-rose-700 ring-rose-200' } : { label: 'Not read yet', badge: 'bg-slate-50 text-slate-600 ring-slate-200' }
}

/** Why the frequency cannot be changed during a check. */
export const WAIT_FOR_CHECK = 'Wait until the check is finished.'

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

/** "1 added, 2 edited": the counts that are not zero. */
export function questionChanges({ added, edited, removed }: { added: number; edited: number; removed: number }): string {
  const said = [[added, 'added'], [edited, 'edited'], [removed, 'removed']].flatMap(([n, word]) => (n ? [`${n} ${word}`] : []))
  return said.length > 0 ? said.join(', ') : 'No changes'
}
