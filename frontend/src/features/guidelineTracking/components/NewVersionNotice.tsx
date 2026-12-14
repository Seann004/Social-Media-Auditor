import { Link } from 'react-router-dom'
import { BellRingingIcon } from '@phosphor-icons/react'
import Button, { buttonClasses } from '../../../components/ui/Button'
import { changeSummary, shownTime, versionTitle } from '../format'
import { comparePath } from '../paths'
import type { GuidelineVersion } from '../types'

interface NewVersionNoticeProps {
  version: GuidelineVersion
  previous: GuidelineVersion | null
  isAdmin: boolean
  busy: boolean
  onReviewed: () => void
}

export default function NewVersionNotice({ version, previous, isAdmin, busy, onReviewed }: NewVersionNoticeProps) {
  return (
    <section aria-label="New version" className="flex flex-wrap items-center gap-x-6 gap-y-3 bg-amber-50 border border-amber-200 rounded-xl px-5 md:px-6 py-4">
      <BellRingingIcon size={20} weight="fill" className="text-amber-600 shrink-0" aria-hidden />
      <div className="flex-1 min-w-[14rem]">
        <p className="text-sm font-semibold text-amber-900">{versionTitle(version)} was found {version.origin === 'archive' ? 'in the Internet Archive' : 'on the website'}</p>
        <p className="text-sm text-amber-800 tabular-nums">
          {version.changeCounts ? `${changeSummary(version.changeCounts)}. ` : ''}{shownTime(version.createdAt)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {isAdmin && <Button variant="secondary" size="xs" onClick={onReviewed} disabled={busy}>Mark as reviewed</Button>}
        {previous && <Link to={comparePath(version.guidelineId, previous.id, version.id)} className={buttonClasses('primary', 'xs')}>See what changed</Link>}
      </div>
    </section>
  )
}
