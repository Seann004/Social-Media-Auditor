import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { UploadSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import { checkNow, editVersion, messageOf } from '../api'
import ChecklistCard from '../components/ChecklistCard'
import CheckLog from '../components/CheckLog'
import { ErrorNote } from '../components/Dialog'
import NewVersionNotice from '../components/NewVersionNotice'
import { BackLink } from '../components/PageHeader'
import SourceCard from '../components/SourceCard'
import { CARD } from '../components/styles'
import UpdatesCard from '../components/UpdatesCard'
import VersionDialogs, { type OpenDialog } from '../components/VersionDialogs'
import VersionList from '../components/VersionList'
import type { GuidelineCheck, GuidelineVersion, TrackingState } from '../types'
import { useKnownSources } from '../useKnownSources'
import { useTracking } from '../useTracking'

/** In the address of a reminder to look at a website by hand. */
const UPLOAD = 'upload'

interface Outcome {
  failed: boolean
  text: string
}

/** Starts afresh for each guideline, so that nothing said about one shows on another. */
export default function GuidelineVersionsPage() {
  const { id = '' } = useParams()
  return <VersionsOf key={id} id={id} />
}

function VersionsOf({ id }: { id: string }) {
  const guideline = useStore((s) => s.guidelines.find((g) => g.id === id))
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const { state, setState, error, retry, preparing } = useTracking(id)
  const [params, setParams] = useSearchParams()
  const suggested = useKnownSources(isAdmin).get(id)
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [busy, setBusy] = useState<'check' | 'review' | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  function close() {
    setDialog(null)
    if (params.has(UPLOAD)) setParams({}, { replace: true })
  }
  const tell = (check: GuidelineCheck) => setOutcome({ failed: check.status === 'failed', text: check.detail ?? 'The check is finished.' })

  /** A change asked for outside a dialog: its failure shows on the page. */
  async function run(what: 'check' | 'review', work: () => Promise<TrackingState>) {
    setBusy(what)
    setOutcome(null)
    try {
      setState(await work())
    } catch (err) {
      setOutcome({ failed: true, text: messageOf(err) })
    } finally {
      setBusy(null)
    }
  }

  const check = () => run('check', async () => {
    const done = await checkNow(id)
    tell(done.check)
    return done.state
  })

  return (
    <div className="max-w-[1400px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <BackLink to="/guidelines">Guidelines</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4 mt-2 mb-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight break-words">{guideline?.name ?? 'Guideline'}</h1>
          <p className="text-slate-500 text-sm mt-1">The official document, its versions and what changed between them</p>
        </div>
        {isAdmin && state && (
          <Button variant="secondary" onClick={() => setDialog({ kind: 'upload' })} disabled={busy !== null}>
            <UploadSimpleIcon size={16} aria-hidden />Upload a version
          </Button>
        )}
      </div>

      {error && (
        <div className="space-y-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={retry}>Try again</Button>
        </div>
      )}
      {!error && !state && <Skeleton />}
      {state && (
        <div className="space-y-5">
          {outcome && (outcome.failed ? <ErrorNote>{outcome.text}</ErrorNote> : (
            <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5">{outcome.text}</p>
          ))}
          <Notice state={state} isAdmin={isAdmin} busy={busy !== null}
            onReviewed={(v) => run('review', async () => (await editVersion(id, v.id, { reviewed: true })).state)} />
          <UpdatesCard key={`${preparing} ${state.versions[0]?.id}`} guidelineId={id} preparing={preparing} />
          <ChecklistCard guidelineId={id} isAdmin={isAdmin} />
          <SourceCard source={state.source} publisher={suggested?.publisher} isAdmin={isAdmin} checking={busy === 'check'} onCheck={check}
            onSetUp={() => setDialog({ kind: 'track' })} onStop={() => setDialog({ kind: 'stop' })} />
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_24rem] gap-5 items-start">
            <section aria-labelledby="history-title" className={CARD}>
              <h2 id="history-title" className="text-base font-semibold text-slate-900 px-5 md:px-6 py-4 border-b border-slate-100">Version history</h2>
              {state.versions.length === 0 ? (
                <p className="text-sm text-slate-500 px-5 md:px-6 py-8 text-center">
                  No version is saved yet. {isAdmin ? 'Track the web address above, or upload the PDF.' : 'An admin can track its web address or upload the PDF.'}
                </p>
              ) : (
                <VersionList guidelineId={id} versions={state.versions} isAdmin={isAdmin} busy={busy !== null}
                  onView={(version) => setDialog({ kind: 'view', version })}
                  onRename={(version) => setDialog({ kind: 'rename', version })}
                  onDelete={(version) => setDialog({ kind: 'delete', version })} />
              )}
            </section>
            <CheckLog checks={state.checks} versions={state.versions} />
          </div>
        </div>
      )}

      {state && (
        <VersionDialogs dialog={dialog ?? (isAdmin && params.has(UPLOAD) ? { kind: 'upload' } : null)} guidelineId={id} state={state} suggested={suggested} onState={setState} onChecked={tell}
          onSaid={(text) => setOutcome(text === null ? null : { failed: false, text })} onClose={close} />
      )}
    </div>
  )
}

interface NoticeProps {
  state: TrackingState
  isAdmin: boolean
  busy: boolean
  onReviewed: (version: GuidelineVersion) => void
}

/** The newest version that nobody has looked at yet. */
function Notice({ state: { versions }, isAdmin, busy, onReviewed }: NoticeProps) {
  const at = versions.findIndex((v) => v.reviewedAt === null)
  if (at === -1) return null
  return <NewVersionNotice version={versions[at]} previous={versions[at + 1] ?? null} isAdmin={isAdmin} busy={busy} onReviewed={() => onReviewed(versions[at])} />
}

function Skeleton() {
  return (
    <div className="space-y-5 animate-pulse" aria-label="Loading">
      <div className={`${CARD} h-40`} />
      <div className={`${CARD} h-64`} />
    </div>
  )
}
