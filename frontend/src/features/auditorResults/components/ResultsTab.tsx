import { useMemo, useState } from 'react'
import { SpinnerIcon as Spinner, WarningCircleIcon as WarningCircle } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { ResolutionInfo } from '../../../store/useStore'
import type { AuditResponse, ChecklistItem, Guideline } from '../../../types'
import type { Assignment } from '../../assignments/types'
import type { Picture } from '../types'
import { useAuditorResults } from '../useAuditorResults'
import AuditorDetail from './AuditorDetail'
import AuditorTable from './AuditorTable'

interface Props {
  projectId: string
  /** The items that are on. */
  items: readonly ChecklistItem[]
  /** Everyone's answers, by project and item. */
  answers: Readonly<Record<string, AuditResponse[]>>
  finalAnswers: Readonly<Record<string, ResolutionInfo>>
  divided: boolean
  assignments: readonly Assignment[]
  guidelines: readonly Guideline[]
  onViewPicture: (picture: Picture) => void
}

/** What each auditor did. For the head auditor, and read-only. */
export default function ResultsTab({ projectId, items, answers, finalAnswers, divided, assignments, guidelines, onViewPicture }: Props) {
  const { results, error, reload } = useAuditorResults(projectId)
  const [openId, setOpenId] = useState<string | null>(null)
  const project = useMemo(() => ({ projectId, items, answers, divided, assignments }), [projectId, items, answers, divided, assignments])
  const auditors = results?.auditors ?? []
  const current = auditors.filter((a) => a.onProject)
  const left = auditors.filter((a) => !a.onProject)
  const opened = auditors.find((a) => a.userId === openId)
  const filled = results?.filledByAi ?? 0

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
      <div className="px-4 md:px-8 py-6 md:py-8 w-full max-w-6xl">
        {opened ? (
          <AuditorDetail key={opened.userId} project={project} auditor={opened} guidelines={guidelines} finalAnswerOf={(itemId) => finalAnswers[`${projectId}__${itemId}`]}
            nameOf={(userId) => auditors.find((a) => a.userId === userId)?.name ?? 'Another auditor'} onBack={() => setOpenId(null)} onViewPicture={onViewPicture} />
        ) : (
          <>
            <h2 className="text-base font-semibold text-slate-800 mb-1">Results</h2>
            <p className="text-sm text-slate-500 mb-5 max-w-2xl">What each auditor answered. Open an auditor to read their answers, findings and pictures.</p>
            {error && (
              <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-sm text-rose-600">
                <WarningCircle size={16} weight="fill" className="shrink-0" /> {error}
                <Button variant="secondary" size="xs" onClick={() => void reload()}>Try again</Button>
              </div>
            )}
            {!results && !error && <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner size={16} className="animate-spin" /> Loading the results…</p>}
            {results && current.length === 0 && (
              <p className="py-10 px-6 text-center text-sm text-slate-500 bg-white border border-dashed border-slate-200 rounded-xl">No auditors on this project yet</p>
            )}
            {current.length > 0 && <AuditorTable auditors={current} onOpen={setOpenId} />}
            {filled > 0 && (
              <p className="mt-3 text-sm text-slate-500">{filled} {filled === 1 ? 'answer was' : 'answers were'} filled in by the AI earlier, and {filled === 1 ? 'is' : 'are'} not counted as any auditor's.</p>
            )}
            {left.length > 0 && (
              <section aria-labelledby="left-auditors" className="mt-8">
                <h3 id="left-auditors" className="mb-2 text-sm font-semibold text-slate-700">No longer on this project</h3>
                <AuditorTable auditors={left} onOpen={setOpenId} />
              </section>
            )}
          </>
        )}
      </div>
    </div>
  )
}
