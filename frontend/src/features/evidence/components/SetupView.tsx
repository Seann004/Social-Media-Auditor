import type { AppSetupResponse } from '../types'
import AccountRow from './AccountRow'

/** The app address and test accounts, only to look at. */
export default function SetupView({ setup }: { setup: Pick<AppSetupResponse, 'app' | 'accounts'> }) {
  return (
    <div className="space-y-4">
      <div>
        <h4 className="mb-1 text-xs font-medium text-slate-700">App address</h4>
        {setup.app ? (
          <p className="break-all text-sm text-slate-900">{setup.app.appUrl}</p>
        ) : (
          <p className="text-xs text-slate-500">No app address yet.</p>
        )}
      </div>
      <div className="space-y-2">
        <h4 className="text-xs font-medium text-slate-700">Test accounts</h4>
        {setup.accounts.length > 0 ? (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {setup.accounts.map((a) => (
              <AccountRow key={a.id} account={a} />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">No test accounts yet.</p>
        )}
      </div>
    </div>
  )
}
