import { useMemo, useState, type ReactNode } from 'react'
import { ArrowsClockwiseIcon, PlusIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { useIsOpen } from '../../../hooks/useIsOpen'
import { useStore } from '../../../store/useStore'
import { checkNow, dismissPossible, messageOf, trackAddress } from '../api'
import AddWebsiteDialog from '../components/AddWebsiteDialog'
import BulkUploadDialog from '../components/BulkUploadDialog'
import { ErrorNote } from '../components/Dialog'
import { BackLink } from '../components/PageHeader'
import { CARD, FOCUS } from '../components/styles'
import WebsiteRow from '../components/WebsiteRow'
import type { CheckStatus, GuidelineOverview } from '../types'
import { useKnownSources } from '../useKnownSources'
import { useWebsites } from '../useWebsites'

type Show = 'all' | 'look'
type Named = { id: string; name: string }

const needsLook = (o: GuidelineOverview | undefined): boolean => o !== undefined && (o.unreviewed || o.lastStatus === 'failed' || o.pendingUpdates > 0 || o.possible !== null)
const PASSES: Readonly<Record<Show, (o: GuidelineOverview | undefined) => boolean>> = { all: () => true, look: needsLook }
const SHOW_LABEL: readonly [Show, string][] = [['all', 'All'], ['look', 'Needs a look']]

function summaryOf(found: readonly (CheckStatus | null)[]): string {
  const [fresh, failed] = [found.filter((s) => s === 'new_version').length, found.filter((s) => s === 'failed' || s === null).length]
  const facts = [
    fresh === 0 ? 'nothing new' : `${fresh} new ${fresh === 1 ? 'version' : 'versions'}`,
    ...(failed > 0 ? [`${failed} could not be checked`] : []),
  ]
  return `${found.length} ${found.length === 1 ? 'website' : 'websites'} checked: ${facts.join(', ')}.`
}

/** The websites an admin added, each with the guideline it is for. */
export default function WebsitesPage() {
  const all = useStore((s) => s.guidelines)
  const isLoadingLibrary = useStore((s) => s.loading)
  const libraryError = useStore((s) => s.dbError)
  const loadLibrary = useStore((s) => s.initFromDb)
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const guidelines = useMemo(() => all.filter((g) => !g.isDeleted && !g.projectId), [all])
  const { overview, error, reload } = useWebsites()
  const known = useKnownSources(isAdmin)
  const [show, setShow] = useState<Show>('all')
  const [dialog, setDialog] = useState<'add' | 'upload' | null>(null)
  const [checking, setChecking] = useState<{ id: string; at: number; of: number } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const isOpen = useIsOpen()

  const hasNoLibrary = guidelines.length === 0 && !isLoadingLibrary && libraryError !== null
  const problem = error ?? (hasNoLibrary ? `The guidelines could not be loaded: ${libraryError}` : null)
  const tracked = guidelines.filter((g) => overview?.get(g.id)?.tracked)
  const untracked = guidelines.filter((g) => !overview?.get(g.id)?.tracked)

  /** One after another, to go easy on the websites. Stops when the page is left. */
  async function check(list: readonly Named[]) {
    setSaid(null)
    let found: readonly { status: CheckStatus | null; text: string }[] = []
    for (const [i, { id, name }] of list.entries()) {
      if (!isOpen()) return
      setChecking({ id, at: i + 1, of: list.length })
      const one = await checkNow(id).then(
        ({ check: { status, detail } }) => ({ status, text: `${name}: ${detail ?? 'The check is finished.'}` }),
        (err: unknown) => ({ status: null, text: `${name}: ${messageOf(err)}` }),
      )
      found = [...found, one]
    }
    if (!isOpen()) return
    setChecking(null)
    setSaid(list.length === 1 ? found[0].text : summaryOf(found.map((f) => f.status)))
    reload()
  }

  /** Accept or Not this one, on a possible new version. */
  async function decide({ id, name }: Named, accept: boolean) {
    const o = overview?.get(id)
    if (!o?.possible || !o.url || !o.frequency) return
    setSaid(null)
    setChecking({ id, at: 1, of: 1 })
    const text = await (accept
      ? trackAddress(id, { url: o.url, mode: 'link', documentUrl: o.possible.url, frequency: o.frequency }).then(({ check: c }) => c.detail ?? 'It is followed from now on.')
      : dismissPossible(id).then(() => null)
    ).catch((err: unknown) => messageOf(err))
    if (!isOpen()) return
    setChecking(null)
    if (text) setSaid(`${name}: ${text}`)
    reload()
  }

  function tryAgain() {
    if (error) reload()
    if (hasNoLibrary) void loadLibrary()
  }

  const close = () => setDialog(null)
  const candidates = () => guidelines.map(({ id, name, itemCount }) => ({ id, name, itemCount, versionCount: overview?.get(id)?.versionCount ?? 0, words: known.get(id)?.words ?? [] }))

  return (
    <div className="max-w-[1400px] mx-auto px-4 md:px-8 py-6 md:py-8">
      <BackLink to="/guidelines">Guidelines</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-4 mt-2 mb-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Websites</h1>
          <p className="text-slate-500 text-sm mt-1 max-w-2xl">The websites that are tracked, the guideline each is for, and how the last check went. Any website can be added: a page, or a PDF.</p>
        </div>
        {isAdmin && overview && (
          <div className="flex flex-wrap gap-2">
            {tracked.length > 0 && <Button variant="secondary" onClick={() => setDialog('add')} disabled={checking !== null}><PlusIcon size={16} aria-hidden />Add website</Button>}
            <Button variant="secondary" onClick={() => setDialog('upload')} disabled={checking !== null}><UploadSimpleIcon size={16} aria-hidden />Upload PDFs</Button>
            {tracked.length > 0 && (
              <Button onClick={() => void check(tracked)} disabled={checking !== null}>
                <ArrowsClockwiseIcon size={16} className={checking ? 'animate-spin' : ''} aria-hidden />
                {checking && checking.of > 1 ? `Checking ${checking.at} of ${checking.of}…` : 'Check all websites'}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="space-y-5">
        {problem && <div className="space-y-3"><ErrorNote>{problem}</ErrorNote><Button variant="secondary" size="sm" onClick={tryAgain}>Try again</Button></div>}
        {said && <p role="status" className="text-sm text-slate-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2.5 break-words">{said}</p>}
        {!overview && !error && <div className={`${CARD} h-64 animate-pulse`} aria-label="Loading" />}
        {overview && !hasNoLibrary && (
          <section aria-label="Tracked websites" className={CARD}>
            <div role="group" aria-label="Which websites" className="flex flex-wrap gap-1.5 px-5 md:px-6 py-3.5 border-b border-slate-100">
              {SHOW_LABEL.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key)}
                  className={`px-3 py-1 text-xs font-semibold rounded-full border transition-colors ${FOCUS} ${show === key ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  {label} <span className="tabular-nums">{tracked.filter((g) => PASSES[key](overview.get(g.id))).length}</span>
                </button>
              ))}
            </div>
            <List guidelines={tracked.filter((g) => PASSES[show](overview.get(g.id)))} isLoading={isLoadingLibrary && guidelines.length === 0}
              empty={tracked.length > 0 ? 'No website here.' : <Empty onAdd={isAdmin ? () => setDialog('add') : null} />}>
              {(g) => (
                <WebsiteRow key={g.id} guideline={g} overview={overview.get(g.id)}
                  actions={isAdmin ? {
                    onCheck: () => void check([g]), isChecking: checking?.id === g.id, disabled: checking !== null,
                    onAccept: () => void decide(g, true), onDismiss: () => void decide(g, false),
                  } : null} />
              )}
            </List>
          </section>
        )}
      </div>

      {dialog === 'upload' && <BulkUploadDialog candidates={candidates()} onClose={() => { close(); reload() }} />}
      {dialog === 'add' && (
        <AddWebsiteDialog library={guidelines} untracked={untracked} known={known} onClose={close} onAdded={(text, created) => {
          setSaid(text)
          if (created) void loadLibrary()
          reload()
        }} />
      )}
    </div>
  )
}

function List({ guidelines, isLoading, empty, children }: { guidelines: readonly Named[]; isLoading: boolean; empty: ReactNode; children: (guideline: Named) => ReactNode }) {
  if (guidelines.length === 0) return <div className="text-sm text-slate-500 px-6 py-10 text-center">{isLoading ? 'Loading the guidelines…' : empty}</div>
  return <ul className="divide-y divide-slate-100">{guidelines.map(children)}</ul>
}

function Empty({ onAdd }: { onAdd: (() => void) | null }) {
  return (
    <div className="space-y-3">
      <p>No website is tracked yet.{onAdd ? ' Add one, and the app checks it for new versions.' : ' An admin can add one.'}</p>
      {onAdd && <Button onClick={onAdd}><PlusIcon size={16} aria-hidden />Add website</Button>}
    </div>
  )
}
