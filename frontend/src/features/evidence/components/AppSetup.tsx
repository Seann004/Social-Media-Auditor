import { Fragment, useId, useState } from 'react'
import { CaretRightIcon as CaretRight, PlusIcon as Plus } from '@phosphor-icons/react'
import { addTestAccount, deleteTestAccount, saveAppSource, sentenceOf, updateTestAccount } from '../api'
import type { AppSetupResponse, SharedFromView, TestAccountInput, TestAccountView } from '../types'
import { useConnectionCheck } from '../useConnectionCheck'
import { useSignInWindow } from '../useSignInWindow'
import AccountRow from './AccountRow'
import SharedSetupNote from './SharedSetupNote'
import SignInWindow from './SignInWindow'
import TestAccountForm from './TestAccountForm'

interface Props {
  projectId: string
  setup: AppSetupResponse
  onSaved(): void | Promise<void>
  /** The audit is locked. Its accounts can still be connected and checked, because other projects may use them. */
  disabled?: boolean
  /** False when the server has no key: accounts can be listed and removed, not added, edited or connected. */
  canWriteAccounts?: boolean
  /** A run is signing the accounts in: until it ends, only one that needs reconnecting can be connected. */
  accountsInUse?: boolean
  /** The app's screens are being saved: a connected account can't be checked until that ends. Others can be connected. */
  savingScreens?: boolean
}

const FIELD = 'w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50'

const lines = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
const IN_USE = "A check is using the test accounts. You can connect or check them once it's finished."
const SAVING = "The app's screens are being saved. You can check this account once that's finished."
const REPLACES_SHARED = 'The first account you add here replaces the shared ones.'
const LIST = 'divide-y divide-slate-100 rounded-lg border border-slate-200'
const TEXT_BUTTON = 'rounded text-xs font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500'

type Editing = { kind: 'new' } | { kind: 'edit'; account: TestAccountView } | null

/** The app address and test accounts a project uses: its own, or those of another project of the same head auditor. */
export default function AppSetup(props: Props) {
  const { setup, disabled = false, canWriteAccounts = true } = props
  const [wantsOwn, setWantsOwn] = useState(false)
  if (setup.sharedFrom && !wantsOwn) {
    return <SharedSetup setup={setup} from={setup.sharedFrom} onUseOthers={canWriteAccounts ? () => setWantsOwn(true) : undefined} disabled={disabled} />
  }
  return <OwnSetup {...props} onKeepShared={setup.sharedFrom ? () => setWantsOwn(false) : undefined} />
}

interface SharedProps {
  setup: AppSetupResponse
  from: SharedFromView
  /** Left out when no account can be added. */
  onUseOthers?: () => void
  disabled: boolean
}

/** Another project's address and accounts: only to look at, because they are connected and changed there. */
function SharedSetup({ setup, from, onUseOthers, disabled }: SharedProps) {
  return (
    <div className="space-y-4">
      <SharedSetupNote from={from} />
      <div>
        <h4 className="mb-1 text-xs font-medium text-slate-700">App address</h4>
        <p className="break-all text-sm text-slate-900">{setup.app?.appUrl}</p>
      </div>
      <div className="space-y-2">
        <h4 className="text-xs font-medium text-slate-700">Test accounts</h4>
        <ul className={LIST}>
          {setup.accounts.map((a) => (
            <AccountRow key={a.id} account={a} />
          ))}
        </ul>
        {onUseOthers ? (
          <button type="button" disabled={disabled} onClick={onUseOthers} className={`${TEXT_BUTTON} disabled:opacity-50`}>
            Use other accounts for this project
          </button>
        ) : null}
      </div>
    </div>
  )
}

interface OwnProps extends Props {
  /** Goes back to the accounts of another project. Left out once the project has its own. */
  onKeepShared?: () => void
}

/** The project's own app address, login domains and test accounts. */
function OwnSetup({ projectId, setup, onSaved, disabled = false, canWriteAccounts = true, accountsInUse = false, savingScreens = false, onKeepShared }: OwnProps) {
  const accounts = setup.sharedFrom ? [] : setup.accounts
  const [appUrl, setAppUrl] = useState(setup.app?.appUrl ?? '')
  const [domains, setDomains] = useState((setup.app?.loginDomains ?? []).join('\n'))
  const [sourceError, setSourceError] = useState<string | null>(null)
  /** The address the server saved, shown until either field is edited. */
  const [savedUrl, setSavedUrl] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  // Login domains are rarely needed: folded away unless some are saved.
  const [advanced, setAdvanced] = useState(() => (setup.app?.loginDomains ?? []).length > 0)
  const advancedId = useId()
  const signIn = useSignInWindow(projectId)
  const connection = useConnectionCheck(projectId, onSaved)
  const inUseId = useId()
  // The run has stopped using an account that needs reconnecting.
  const isInUse = ({ connection: state }: TestAccountView): boolean =>
    (accountsInUse && state !== 'needs_reconnect') || (savingScreens && state === 'connected')

  /** Any edit to the address or the domains clears the "Saved" note: it no longer describes the form. */
  function edit(set: (value: string) => void, value: string): void {
    set(value)
    setSavedUrl(null)
  }

  async function saveSource(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    setSourceError(null)
    setSavedUrl(null)
    try {
      const { app } = await saveAppSource(projectId, appUrl.trim(), lines(domains))
      await onSaved()
      // Only once all went well, so that "Saved" and an error never show together.
      setSavedUrl(app.appUrl)
    } catch (err) {
      setSourceError(sentenceOf(err))
    }
  }

  async function saveAccount(input: TestAccountInput): Promise<string | null> {
    connection.clear()
    try {
      if (editing?.kind === 'edit') await updateTestAccount(projectId, editing.account.id, input)
      else await addTestAccount(projectId, input)
    } catch (err) {
      return sentenceOf(err)
    }
    setEditing(null)
    await onSaved()
    return null
  }

  async function remove(account: TestAccountView): Promise<void> {
    setListError(null)
    connection.clear()
    try {
      await deleteTestAccount(projectId, account.id)
      await onSaved()
    } catch (err) {
      setListError(sentenceOf(err))
    }
  }

  function connect(account: TestAccountView): void {
    connection.clear()
    void signIn.start(account.id)
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => void saveSource(e)} className="space-y-3">
        <div>
          <label htmlFor="app-url" className="mb-1 block text-xs font-medium text-slate-700">App address</label>
          <input id="app-url" value={appUrl} onChange={(e) => edit(setAppUrl, e.target.value)} disabled={disabled} spellCheck={false} className={FIELD} />
        </div>
        <div>
          <button
            type="button"
            onClick={() => setAdvanced((v) => !v)}
            aria-expanded={advanced}
            aria-controls={advancedId}
            className="inline-flex items-center gap-1 rounded text-xs font-medium text-slate-600 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <CaretRight size={12} weight="bold" aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${advanced ? 'rotate-90' : ''}`} />
            Advanced
          </button>
          {advanced ? (
            <div id={advancedId} className="mt-2">
              <label htmlFor="app-login-domains" className="mb-1 block text-xs font-medium text-slate-700">Login domains (one per line)</label>
              <textarea
                id="app-login-domains"
                rows={2}
                value={domains}
                onChange={(e) => edit(setDomains, e.target.value)}
                disabled={disabled}
                spellCheck={false}
                aria-describedby="app-login-domains-help"
                className={`${FIELD} font-mono text-xs`}
              />
              <p id="app-login-domains-help" className="mt-1 text-xs text-slate-500">Only needed if sign-in goes through another website.</p>
            </div>
          ) : null}
        </div>
        {sourceError ? <p role="alert" className="text-xs text-rose-600">{sourceError}</p> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="submit"
            disabled={disabled}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save app address
          </button>
          {savedUrl !== null ? (
            <p role="status" className="min-w-0 text-xs text-slate-700">
              Saved: <span className="break-all font-medium">{savedUrl}</span>
            </p>
          ) : null}
        </div>
      </form>

      <div className="space-y-2">
        <h4 className="text-xs font-medium text-slate-700">Test accounts</h4>
        {canWriteAccounts && accounts.some(isInUse) ? <p id={inUseId} className="text-xs text-slate-500">{accountsInUse ? IN_USE : SAVING}</p> : null}
        {accounts.length > 0 ? (
          <ul className={LIST}>
            {accounts.map((a) => (
              <Fragment key={a.id}>
                <AccountRow
                  account={a}
                  answer={connection.answer?.accountId === a.id ? connection.answer : null}
                  actions={{
                    disabled,
                    canEdit: canWriteAccounts,
                    connectDisabled: isInUse(a) || signIn.accountId !== null || connection.checking,
                    connectReasonId: isInUse(a) ? inUseId : undefined,
                    onConnect: () => connect(a),
                    onCheck: () => void connection.check(a.id),
                    onEdit: () => setEditing({ kind: 'edit', account: a }),
                    onRemove: () => void remove(a),
                  }}
                />
                {signIn.accountId === a.id ? <SignInWindow label={a.label} signIn={signIn} onSaved={onSaved} /> : null}
              </Fragment>
            ))}
          </ul>
        ) : onKeepShared ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-xs text-slate-500">{REPLACES_SHARED}</p>
            <button type="button" onClick={onKeepShared} className={TEXT_BUTTON}>
              Keep using the shared accounts
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-500">No test accounts yet.</p>
        )}
        {listError ? <p role="alert" className="text-xs text-rose-600">{listError}</p> : null}
        {editing ? (
          <TestAccountForm
            key={editing.kind === 'edit' ? editing.account.id : 'new'}
            initial={editing.kind === 'edit' ? editing.account : undefined}
            onSubmit={saveAccount}
            onCancel={() => setEditing(null)}
          />
        ) : canWriteAccounts ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setEditing({ kind: 'new' })}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={14} weight="bold" aria-hidden="true" />
            Add test account
          </button>
        ) : null}
      </div>
    </div>
  )
}
