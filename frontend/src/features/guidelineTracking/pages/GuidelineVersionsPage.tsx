import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { UploadSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import { checkNow, editChecklistVersion, editVersion, fetchChecklistVersions, messageOf, setFrequency } from '../api'
import ChecklistUpdateAction from '../components/ChecklistUpdateAction'
import ChecklistUpdateDialog from '../components/ChecklistUpdateDialog'
import ChecklistVersionDialog from '../components/ChecklistVersionDialog'
import ChecklistVersionGroup from '../components/ChecklistVersionGroup'
import LinkChecklistDialog from '../components/LinkChecklistDialog'
import CheckLog from '../components/CheckLog'
import { ErrorNote } from '../components/Dialog'
import FoundPdfs from '../components/FoundPdfs'
import NewVersionNotice from '../components/NewVersionNotice'
import { BackLink } from '../components/PageHeader'
import SourceCard from '../components/SourceCard'
import { CARD } from '../components/styles'
import VersionDialogs, { type OpenDialog } from '../components/VersionDialogs'
import VersionList, { type ChecklistUnderPdfs } from '../components/VersionList'
import { checklistPath, UPLOAD_PARAM, versionsPath } from '../paths'
import type { ChecklistVersionList, ChecklistVersionSummary, GuidelineCheck, GuidelineVersion, TrackingState, UpdateKind } from '../types'
import { exportChecklistVersion } from '../versionExcel'
import { useChecklistUpdate } from '../useChecklistUpdate'
import { useKnownSources } from '../useKnownSources'
import { useTracking } from '../useTracking'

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
  const { state, setState, error, retry } = useTracking(id)
  const [params, setParams] = useSearchParams()
  const suggested = useKnownSources(isAdmin).get(id)
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [busy, setBusy] = useState<'check' | 'review' | null>(null)
  const [isFoundBusy, setIsFoundBusy] = useState(false)
  const isBusy = busy !== null || isFoundBusy
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [checklist, setChecklist] = useState<ChecklistVersionList | null>(null)
  const update = useChecklistUpdate(id)
  const [asking, setAsking] = useState<UpdateKind | null>(null)
  const [viewing, setViewing] = useState<ChecklistVersionSummary | null>(null)
  const [checklistBusy, setChecklistBusy] = useState<string | null>(null)
  const [linking, setLinking] = useState(false)
  const navigate = useNavigate()

  const pdfIds = state?.versions.map((v) => v.id).join() ?? null
  useEffect(() => {
    if (pdfIds === null) return
    const controller = new AbortController()
    fetchChecklistVersions(id, controller.signal)
      .then((found) => !controller.signal.aborted && setChecklist(found))
      // Not worth a message: the PDF history works without it.
      .catch(() => {})
    return () => controller.abort()
    // A finished update leaves a draft, and other PDFs may change the numbers.
  }, [id, pdfIds, update.job?.status])

  /** A checklist action's failure shows on the page, like the others. */
  async function onChecklist(version: ChecklistVersionSummary, work: () => Promise<void>) {
    setChecklistBusy(version.id)
    setOutcome(null)
    try {
      await work()
    } catch (err) {
      setOutcome({ failed: true, text: messageOf(err) })
    } finally {
      setChecklistBusy(null)
    }
  }

  const downloadChecklist = (version: ChecklistVersionSummary) => onChecklist(version, async () => {
    if (!guideline) throw new Error('This guideline is not loaded yet. Reload the page.')
    await exportChecklistVersion(guideline, version.id)
  })

  /** From the current version: straight to the editor. From an older one: its questions become the draft first. */
  function editChecklist(version: ChecklistVersionSummary) {
    if (version.id === checklist?.versions[0]?.id) return navigate(checklistPath(id))
    void onChecklist(version, async () => {
      await editChecklistVersion(id, version.id)
      navigate(checklistPath(id))
    })
  }

  const checklistRows: ChecklistUnderPdfs | undefined = checklist ? {
    list: checklist, isAdmin, busyId: checklistBusy, onView: setViewing, onEdit: editChecklist, onDownload: downloadChecklist,
  } : undefined

  function close() {
    setDialog(null)
    if (params.has(UPLOAD_PARAM)) setParams({}, { replace: true })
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
          <Notice state={state} isAdmin={isAdmin} busy={isBusy}
            onReviewed={(v) => run('review', async () => (await editVersion(id, v.id, { reviewed: true })).state)} />
          <SourceCard source={state.source} publisher={suggested?.publisher} isAdmin={isAdmin} checking={busy === 'check'} disabled={isBusy} onCheck={check}
            onFrequency={async (frequency) => setState((await setFrequency(id, frequency)).state)}
            onSetUp={() => setDialog({ kind: 'track' })} onStop={() => setDialog({ kind: 'stop' })}
            onLink={isAdmin && guideline?.itemCount === 0 ? () => setLinking(true) : undefined}>
            <FoundPdfs guidelineId={id} isAdmin={isAdmin} disabled={busy !== null} stamp={[state.checks[0]?.id, ...state.versions.map((v) => v.id)].join()} onWorking={setIsFoundBusy}
              onSaved={(after, text) => { setState(after); setOutcome({ failed: false, text }) }} />
          </SourceCard>
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_24rem] gap-5 items-start">
            <section aria-labelledby="history-title" className={CARD}>
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 md:px-6 py-4 border-b border-slate-100">
                <h2 id="history-title" className="text-base font-semibold text-slate-900">Version history</h2>
                {isAdmin && (
                  <Button variant="secondary" size="xs" onClick={() => setDialog({ kind: 'upload' })} disabled={isBusy}>
                    <UploadSimpleIcon size={14} aria-hidden />Upload new version
                  </Button>
                )}
              </div>
              {state.versions.length === 0 ? (
                <p className="text-sm text-slate-500 px-5 md:px-6 py-8 text-center">
                  No PDF version is saved yet. {isAdmin ? 'Track the web address above, or upload the PDF.' : 'An admin can track its web address or upload the PDF.'}
                </p>
              ) : (
                <VersionList guidelineId={id} versions={state.versions} isAdmin={isAdmin} busy={isBusy}
                  onView={(version) => setDialog({ kind: 'view', version })}
                  onRename={(version) => setDialog({ kind: 'rename', version })}
                  onDelete={(version) => setDialog({ kind: 'delete', version })} checklist={checklistRows}
                  latestAction={checklist && update.isLoaded && update.isOffered && (
                    <ChecklistUpdateAction guidelineId={id} pdfs={state.versions} list={checklist} job={update.job} isAdmin={isAdmin} onOpen={setAsking} />
                  )} />
              )}
              {checklistRows && <ChecklistWithoutPdf guidelineId={id} pdfs={state.versions} checklist={checklistRows} />}
            </section>
            <CheckLog checks={state.checks} versions={state.versions} />
          </div>
        </div>
      )}

      {asking && state && state.versions.length > 0 && (
        <ChecklistUpdateDialog guidelineId={id} kind={asking} pdfs={state.versions} madeFromId={madeFromId(checklist, state.versions)}
          onStarted={update.setJob} onClose={() => setAsking(null)} />
      )}
      {viewing && checklist && (
        <ChecklistVersionDialog guidelineId={id} versionId={viewing.id} number={viewing.number}
          previousId={checklist.versions[checklist.versions.findIndex((v) => v.id === viewing.id) + 1]?.id ?? null}
          downloading={checklistBusy !== null} onDownload={() => downloadChecklist(viewing)} onClose={() => setViewing(null)} />
      )}

      {linking && (
        <LinkChecklistDialog guidelineId={id} guidelineName={guideline?.name ?? 'This guideline'} onClose={() => setLinking(false)}
          onLinked={(into) => {
            // The server deleted this guideline: the library on screen drops it too.
            useStore.setState((s) => ({ guidelines: s.guidelines.filter((g) => g.id !== id) }))
            navigate(versionsPath(into))
          }} />
      )}

      {state && (
        <VersionDialogs dialog={dialog ?? (isAdmin && params.has(UPLOAD_PARAM) ? { kind: 'upload' } : null)} guidelineId={id} state={state} suggested={suggested} onState={setState} onChecked={tell}
          onSaid={(text) => setOutcome(text === null ? null : { failed: false, text })} onClose={close} />
      )}
    </div>
  )
}

/** The PDF the current checklist was made from, when it is still here. */
function madeFromId(list: ChecklistVersionList | null, pdfs: readonly GuidelineVersion[]): string | null {
  const basedOn = list?.versions[0]?.basedOn
  return basedOn && !basedOn.deleted ? pdfs.find((v) => v.versionNo === basedOn.versionNo)?.id ?? null : null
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

/** Checklist versions whose PDF is gone or was never kept (all of them when there is no PDF): they have no row above to sit under. */
function ChecklistWithoutPdf({ guidelineId, pdfs, checklist: { list, ...actions } }: { guidelineId: string; pdfs: readonly GuidelineVersion[]; checklist: ChecklistUnderPdfs }) {
  const kept = new Set(pdfs.map((v) => v.versionNo))
  const versions = list.versions.filter((v) => !v.basedOn || v.basedOn.deleted || !kept.has(v.basedOn.versionNo))
  const draft = list.draft && (list.draft.madeFrom === null || !kept.has(list.draft.madeFrom)) ? list.draft : null
  if (versions.length === 0 && !(actions.isAdmin && draft)) return null
  const label = pdfs.length > 0 ? 'Checklist versions without a PDF in this list' : 'Checklist versions'
  return (
    <div className="px-5 md:px-6 py-4 border-t border-slate-100">
      <p className="text-xs font-semibold text-slate-600">{label}</p>
      <ChecklistVersionGroup guidelineId={guidelineId} label={label} versions={versions} currentId={list.versions[0]?.id ?? null}
        draft={draft} collapsible={false} startOpen {...actions} />
    </div>
  )
}
