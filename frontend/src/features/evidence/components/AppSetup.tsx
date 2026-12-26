import { Fragment, useId, useState } from 'react'
import { CaretRightIcon as CaretRight, PlusIcon as Plus } from '@phosphor-icons/react'
import { EvidenceApiError, addTestAccount, deleteTestAccount, saveAppSource, updateTestAccount } from '../api'
import type { AppSetupResponse, TestAccountInput, TestAccountView } from '../types'
import { useSignInWindow } from '../useSignInWindow'
import AccountRow from './AccountRow'
import SignInWindow from './SignInWindow'
import TestAccountForm from './TestAccountForm'

interface Props {
  projectId: string
  setup: AppSetupResponse
  onSaved(): void | Promise<void>
  disabled?: boolean
  /** False when the server has no key: accounts can be listed and removed, not added or edited. */
  canWriteAccounts?: boolean
  /** An app run is going: no sign-in window can be opened. */
  runActive?: boolean
}

const FIELD = 'w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50'

const lines = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
const sentence = (err: unknown): string => (err instanceof EvidenceApiError ? err.message : 'Something went wrong. Try again.')

type Editing = { kind: 'new' } | { kind: 'edit'; account: TestAccountView } | null

/** The app address, login domains and test accounts of a project. */
export default function AppSetup({ projectId, setup, onSaved, disabled = false, canWriteAccounts = true, runActive = false }: Props) {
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
      setSourceError(sentence(err))
    }
  }

  async function saveAccount(input: TestAccountInput): Promise<string | null> {
    try {
      if (editing?.kind === 'edit') await updateTestAccount(projectId, editing.account.id, input)
      else await addTestAccount(projectId, input)
    } catch (err) {
      return sentence(err)
    }
    setEditing(null)
    await onSaved()
    return null
  }

  async function remove(account: TestAccountView): Promise<void> {
    setListError(null)
    try {
      await deleteTestAccount(projectId, account.id)
      await onSaved()
    } catch (err) {
      setListError(sentence(err))
    }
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
        {setup.accounts.length > 0 ? (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {setup.accounts.map((a) => (
              <Fragment key={a.id}>
                <AccountRow
                  account={a}
                  disabled={disabled}
                  canEdit={canWriteAccounts}
                  onEdit={() => setEditing({ kind: 'edit', account: a })}
                  onRemove={() => void remove(a)}
                  onSignIn={() => void signIn.start(a.id)}
                  signInDisabled={runActive || signIn.accountId !== null}
                />
                {signIn.accountId === a.id ? <SignInWindow label={a.label} signIn={signIn} onSaved={onSaved} /> : null}
              </Fragment>
            ))}
          </ul>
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
