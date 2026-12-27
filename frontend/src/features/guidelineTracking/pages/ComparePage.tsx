import { useEffect, useMemo, useRef } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import CompareView, { type StartAt } from '../components/CompareView'
import { ErrorNote } from '../components/Dialog'
import { BackLink } from '../components/PageHeader'
import { versionsPath } from '../paths'
import { useTracking } from '../useTracking'

export default function ComparePage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const guideline = useStore((s) => s.guidelines.find((g) => g.id === id))
  const { state, error, retry } = useTracking(id)
  const versions = state?.versions ?? []
  // Without versions in the address, the newest two.
  const from = params.get('from') ?? versions[1]?.id
  const to = params.get('to') ?? versions[0]?.id

  const [change, page] = [params.get('change'), Number(params.get('page'))]
  const startAt = useMemo((): StartAt | null => (change ? { key: change, page: Number.isInteger(page) && page > 0 ? page : null } : null), [change, page])

  // A notice can lead to a version that was saved after this page read the list. Looked for once.
  const wanted = [from, to].filter((v) => v !== undefined && !versions.some((known) => known.id === v)).join(' ')
  const lookedFor = useRef('')
  useEffect(() => {
    if (!state || wanted === '' || lookedFor.current === wanted) return
    lookedFor.current = wanted
    retry()
  }, [state, wanted, retry])

  function pick(a: string, b: string) {
    const numberOf = (versionId: string) => versions.find((v) => v.id === versionId)?.versionNo ?? 0
    const [older, newer] = numberOf(a) <= numberOf(b) ? [a, b] : [b, a]
    setParams({ from: older, to: newer }, { replace: true })
  }

  return (
    <div className="h-full min-h-[32rem] flex flex-col">
      <div className="px-4 md:px-6 pt-3 pb-2 bg-white shrink-0">
        <BackLink to={versionsPath(id)}>Version history</BackLink>
        <h1 className="text-lg font-semibold text-slate-900 tracking-tight truncate" title={guideline?.name}>{guideline?.name ?? 'Guideline'}</h1>
        {error && <div className="space-y-2 mt-2"><ErrorNote>{error}</ErrorNote><Button variant="secondary" size="sm" onClick={retry}>Try again</Button></div>}
      </div>
      {!state && !error && <p className="text-sm text-slate-500 text-center py-16 animate-pulse">Loading the versions…</p>}
      {state && (from && to ? (
        <CompareView key={`${from} ${to}`} guidelineId={id} versions={versions} from={from} to={to} startAt={startAt} onPick={pick} />
      ) : (
        <p className="text-sm text-slate-500 text-center px-6 py-16">A comparison needs two versions. Upload an earlier edition, or wait until the website publishes a new one.</p>
      ))}
    </div>
  )
}
