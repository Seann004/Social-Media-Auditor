import { startAppRun } from '../api'
import { MAX_APP_ITEMS, accountsLine, appRunBlocker, isAppSetupComplete, usesAccounts } from '../appState'
import type { PickItem } from '../appState'
import type { AppSetupResponse, ItemKindView } from '../types'
import type { UseEvidenceResult } from '../useEvidence'
import { useItemRun } from '../useItemRun'
import AppItemPicker from './AppItemPicker'
import AppSetup from './AppSetup'
import DrawerStep, { SetupStep } from './DrawerStep'
import LiveRunView from './LiveRunView'
import RunFooter from './RunFooter'

interface Props {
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

/** The App branch of the drawer: ② the set-up, ③ the item picker, and the action bar with Run. */
export default function AppRunSection({ projectId, setup, items, evidence, locked, onStarted, onSetupSaved, kinds }: Props) {
  const { setChosen, picked, busy, message, running, start: run } = useItemRun({
    items,
    run: evidence.run,
    startRun: (ids) => startAppRun(projectId, ids),
    onStarted,
  })
  const blocker = appRunBlocker({
    hasApp: setup.app !== null,
    accounts: setup.accounts,
    picked: picked.size,
    secretKeyConfigured: setup.secretKeyConfigured,
    locked,
    running,
  })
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
        />
      </SetupStep>
      <DrawerStep n={3} title="Items and run" state={complete ? 'current' : 'todo'}>
        {setup.secretKeyConfigured ? (
          <AppItemPicker items={items} picked={picked} onChange={setChosen} limit={MAX_APP_ITEMS} source="app" kinds={kinds} />
        ) : (
          <p className="text-xs text-slate-500">Items can be picked once the server is set up for checks inside the app.</p>
        )}
      </DrawerStep>
      <LiveRunView projectId={projectId} run={evidence.run} />
      <RunFooter
        summary={`${plural(picked.size, 'item')} · ${accountsLine(setup.accounts)}`}
        reason={blocker}
        message={message}
        showButton={!locked}
        label="Run app check"
        onRun={() => void run()}
        disabled={blocker !== null || busy}
      />
    </>
  )
}
