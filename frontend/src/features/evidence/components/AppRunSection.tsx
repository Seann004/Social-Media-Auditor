import { useId, useMemo, useState } from 'react'
import { CaretRightIcon as CaretRight } from '@phosphor-icons/react'
import { startAppRun } from '../api'
import { MAX_APP_ITEMS, accountsLine, appRunBlocker, isAppSetupComplete, needsReconnecting, pickNote, usesAccounts } from '../appState'
import type { PickItem } from '../appState'
import { isAudit } from '../auditState'
import type { AppSetupResponse, ItemKindView, PanelMode } from '../types'
import type { UseEvidenceResult } from '../useEvidence'
import { useItemPlaces } from '../useItemPlaces'
import { isRunActive, useItemRun } from '../useItemRun'
import { useWholeAudit } from '../useWholeAudit'
import AppItemPicker from './AppItemPicker'
import AppSetup from './AppSetup'
import DrawerStep, { SetupStep } from './DrawerStep'
import LiveRunView from './LiveRunView'
import RunFooter from './RunFooter'
import NotSetUpNote from './NotSetUpNote'
import SetupOnlyNote from './SetupOnlyNote'
import SetupView from './SetupView'
import SharedSetupNote from './SharedSetupNote'
import WholeAudit, { ScreensLine } from './WholeAudit'

interface Props {
  mode: PanelMode
  hasAuditor: boolean
  projectId: string
  setup: AppSetupResponse
  items: PickItem[]
  evidence: UseEvidenceResult
  locked: boolean
  /** Called after a run was started (or refused as already running), to reload the panel. */
  onStarted(): void | Promise<void>
  /** Reloads the app address and accounts. */
  onSetupSaved(): void | Promise<void>
  /** The AI's high-confidence kind of each item, for the picker's chips. */
  kinds?: ReadonlyMap<string, ItemKindView>
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** The folded line of a complete app set-up: `App · <address> · 1 account connected (from "Instagram audit")`. */
function AppSummary({ setup }: { setup: AppSetupResponse }) {
  const { sharedFrom } = setup
  return (
    <>
      App · <span className="break-all font-medium">{setup.app?.appUrl}</span> · {accountsLine(setup.accounts)}
      {sharedFrom ? ` (from ${sharedFrom.title === null ? 'another project' : `"${sharedFrom.title}"`})` : null}
    </>
  )
}

/** The App branch of the drawer. Two components, because a head auditor may not ask for what running needs. */
export default function AppRunSection(props: Props) {
  if (props.mode === 'setup') return <AppSetUp {...props} />
  // Nothing to look at or pick until the head auditor has saved an app address.
  return props.setup.app === null ? <NotSetUpNote source="app" /> : <AppRun {...props} />
}

/** The live view. An audit waits for nobody, so there is nothing to clear in one. */
const AppLive = ({ mode, projectId, evidence }: Pick<Props, 'mode' | 'projectId' | 'evidence'>) => (
  <LiveRunView mode={mode} projectId={projectId} run={isAudit(evidence.run) ? null : evidence.run} />
)

/** For the head auditor: ② the set-up, and what happens next. */
function AppSetUp({ mode, hasAuditor, projectId, setup, evidence, locked, onSetupSaved }: Props) {
  const running = isRunActive(evidence.run)
  const complete = isAppSetupComplete(setup)
  return (
    <>
      <SetupStep complete={complete} summary={<AppSummary setup={setup} />}>
        <AppSetup
          projectId={projectId}
          setup={setup}
          onSaved={onSetupSaved}
          disabled={locked}
          canWriteAccounts={setup.secretKeyConfigured}
          accountsInUse={running && evidence.run !== null && usesAccounts(evidence.run)}
          savingScreens={setup.saving}
        />
      </SetupStep>
      {/* Only saving and its problems: how many screens are saved is for the auditor. */}
      <ScreensLine setup={{ ...setup, screens: null }} />
      <SetupOnlyNote ready={complete && !locked && !running} hasAuditor={hasAuditor} />
      <AppLive mode={mode} projectId={projectId} evidence={evidence} />
    </>
  )
}

/** For the auditor: ② the set-up to look at, ③ the item picker with its action bar, under the audit of the whole checklist when that is offered. */
function AppRun({ mode, projectId, setup, items, evidence, locked, onStarted, kinds }: Props) {
  // What an item still needs depends on the accounts, and an item may have been added or reworded.
  const mark = [...setup.accounts.map((a) => `${a.id}:${a.connection}:${a.untouched}:${a.ageGroup}:${a.age}:${a.label}`), ...items.map((i) => `${i.id}:${i.label}`)].join('|')
  const places = useItemPlaces(projectId, { enabled: true, mark })
  const choosable = useMemo(() => items.filter((item) => pickNote(places.get(item.id)).canPick), [items, places])
  const needAccounts = items.some((item) => (places.get(item.id)?.missing.length ?? 0) > 0 && !pickNote(places.get(item.id)).isLocked)
  const audit = useWholeAudit({ projectId, run: evidence.run, setup, onStarted })
  const { setChosen, picked, busy, message, running, start: run } = useItemRun({
    items: choosable,
    run: evidence.run,
    startRun: (ids) => startAppRun(projectId, ids),
    onStarted,
  })
  const blocker = appRunBlocker({
    hasApp: setup.app !== null,
    accounts: setup.accounts,
    picked: picked.size,
    allNeedAccounts: needAccounts && choosable.length === 0,
    secretKeyConfigured: setup.secretKeyConfigured,
    locked,
    running,
  })
  const complete = isAppSetupComplete(setup)
  // Until the user folds or opens it: open when picking is the only way to check, and nothing is being checked.
  const [isOpened, setIsOpened] = useState<boolean | null>(null)
  const isPicking = isOpened ?? (audit.isOff && !running)
  const foldLabel = picked.size > 0 && !isPicking ? `${plural(picked.size, 'item')} picked` : audit.isOff ? 'Pick items' : 'Check only some items'
  const runAndFold = async (): Promise<void> => {
    if (await run()) setIsOpened(false)
  }
  const pickerId = useId()

  return (
    <>
      <SetupStep complete={complete} summary={null} canEdit={false}>
        <div className="space-y-4">
          {setup.sharedFrom ? <SharedSetupNote from={setup.sharedFrom} canChange={false} /> : null}
          <SetupView setup={setup} />
        </div>
      </SetupStep>
      <DrawerStep n={3} title="Items and run" state={complete ? 'current' : 'todo'}>
        <div className="space-y-3">
          <WholeAudit audit={audit} setup={setup} run={evidence.run} locked={locked} />
          <button
            type="button"
            onClick={() => setIsOpened(!isPicking)}
            aria-expanded={isPicking}
            aria-controls={pickerId}
            className="inline-flex items-center gap-1.5 rounded py-1 text-sm font-medium text-slate-700 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <CaretRight size={12} weight="bold" aria-hidden="true" className={`shrink-0 text-slate-500 transition-transform motion-reduce:transition-none ${isPicking ? 'rotate-90' : ''}`} />
            {foldLabel}
          </button>
          <div id={pickerId}>
            {!isPicking ? null : setup.secretKeyConfigured ? (
              <>
                {needAccounts && choosable.length > 0 && setup.accounts.length > 0 && !needsReconnecting(setup) ? (
                  <p className="mb-2 text-xs text-slate-600">Some items need a test account that isn't set up yet. Ask the head auditor to set it up.</p>
                ) : null}
                <AppItemPicker items={items} picked={picked} onChange={setChosen} limit={MAX_APP_ITEMS} source="app" kinds={kinds} places={places} />
              </>
            ) : (
              <p className="text-xs text-slate-500">Items can be picked once the server is set up for checks inside the app.</p>
            )}
          </div>
        </div>
      </DrawerStep>
      <AppLive mode={mode} projectId={projectId} evidence={evidence} />
      {isPicking ? (
        <RunFooter
          summary={`${plural(picked.size, 'item')} · ${accountsLine(setup.accounts)}`}
          reason={blocker}
          message={message}
          showButton={!locked}
          label="Run app check"
          onRun={() => void runAndFold()}
          disabled={blocker !== null || busy}
        />
      ) : null}
    </>
  )
}
