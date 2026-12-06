/**
 * Starts the audit Chrome: a real Chrome on its own "audit" profile (never your everyday one), with the
 * remote-control port on, so the app audit can run in it on your own connection. Then prints the two settings
 * for backend/.env. The audit keeps checking every address before Chrome may load it.
 *
 * Run from backend/:  npm run audit-chrome
 *   CHROME_PATH   the Chrome to start, when it is not in a standard place
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { AUDIT_CHROME_DEBUG_PORT, AUDIT_CHROME_PROFILE_DIR } from '../src/features/evidence/config.js'

type Env = Record<string, string | undefined>

function standardPlaces(env: Env, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((root): root is string => Boolean(root))
    return roots.map((root) => `${root}/Google/Chrome/Application/chrome.exe`)
  }
  if (platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']
}

/** CHROME_PATH when given, else the first standard install place that exists, else null. */
export function findChrome(env: Env, platform: NodeJS.Platform, exists: (path: string) => boolean = existsSync): string | null {
  if (env.CHROME_PATH) return env.CHROME_PATH
  return standardPlaces(env, platform).find((path) => exists(path)) ?? null
}

export function chromeArgs(profileDir: string, port: number): string[] {
  return [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check']
}

/** The two settings that switch the app audit to this Chrome. */
export function envLines(port: number): string[] {
  return [`BROWSER_WS_ENDPOINT=http://127.0.0.1:${port}`, 'BROWSER_OWN_CHROME=on']
}

function main(): void {
  const chrome = findChrome(process.env, process.platform)
  if (chrome === null) {
    console.error('Chrome was not found. Install Google Chrome, or set CHROME_PATH to the Chrome to start.')
    process.exitCode = 1
    return
  }
  const backendDir = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const profileDir = join(backendDir, AUDIT_CHROME_PROFILE_DIR)
  const child = spawn(chrome, chromeArgs(profileDir, AUDIT_CHROME_DEBUG_PORT), { detached: true, stdio: 'ignore' })
  child.on('error', (err) => {
    console.error(`Chrome could not be started: ${err.message}`)
    process.exitCode = 1
  })
  child.unref()
  console.log(`Started the audit Chrome with its own profile in ${profileDir}.`)
  console.log('Put these two lines in backend/.env, then restart the backend:\n')
  for (const line of envLines(AUDIT_CHROME_DEBUG_PORT)) console.log(line)
  console.log('\nKeep this Chrome open while an app audit runs. If a page asks to prove you are human, solve it there.')
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
