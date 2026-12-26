import type { UseSignInWindowResult } from '../useSignInWindow'
import LivePictureView from './LivePicture'

const NEVER_TYPES = 'Click and type in the picture. SafetyAudit never types or solves anything here.'
const BUTTON = 'rounded-lg px-3 py-1.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50'

interface Props {
  label: string
  signIn: UseSignInWindowResult
  /** Called once the sign-in was saved, to reload the accounts. */
  onSaved(): void | Promise<void>
}

/**
 * The sign-in window, shown under its account: a live picture of SafetyAudit's own browser on the app's sign-in page.
 * The auditor signs in there (and answers any code or puzzle); Done saves the sign-in so later runs start signed in.
 */
export default function SignInWindow({ label, signIn: win, onSaved }: Props) {
  const refused = win.windowId === null && win.error !== null

  async function finish(): Promise<void> {
    if (await win.done()) await onSaved()
  }

  return (
    <li>
      <section aria-label={`Sign in to the app as ${label}`} className="border-t border-slate-100 bg-slate-50/60 px-3 py-3">
        <p className="text-sm font-semibold text-slate-900">Sign in to the app as {label}</p>
        <p className="mt-0.5 text-xs text-slate-600">{NEVER_TYPES}</p>
        <div className="mt-2">
          {win.picture ? (
            <LivePictureView picture={win.picture} interactive={!refused} onClick={win.click} onDrag={win.drag} onKeys={win.keys} />
          ) : refused ? null : (
            <p className="text-xs text-slate-500">Opening the app…</p>
          )}
        </div>
        {win.busy && (
          <p aria-live="polite" className="mt-1 text-xs text-slate-500">
            Sending…
          </p>
        )}
        {win.error && (
          <p role="alert" className="mt-1 text-xs text-rose-600">
            {win.error}
          </p>
        )}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {refused ? (
            <button type="button" onClick={win.close} className={`${BUTTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
              Close
            </button>
          ) : (
            <>
              <button type="button" onClick={win.close} className={`${BUTTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
                Cancel
              </button>
              <button
                type="button"
                disabled={win.windowId === null || win.busy}
                onClick={() => void finish()}
                className={`${BUTTON} bg-blue-600 text-white hover:bg-blue-700`}
              >
                Done
              </button>
            </>
          )}
        </div>
      </section>
    </li>
  )
}
