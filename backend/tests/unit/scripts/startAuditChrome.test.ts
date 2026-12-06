import { describe, expect, it } from 'vitest'
import { chromeArgs, envLines, findChrome } from '../../../scripts/startAuditChrome.js'

/** The audit Chrome starter, without starting a real Chrome. */
describe('findChrome', () => {
  const none = () => false

  it('uses CHROME_PATH when it is given', () => {
    expect(findChrome({ CHROME_PATH: 'D:/Chrome/chrome.exe' }, 'win32', none)).toBe('D:/Chrome/chrome.exe')
  })

  it('otherwise uses the first standard install location that exists', () => {
    const exists = (path: string) => path.includes('Program Files (x86)')
    expect(findChrome({ PROGRAMFILES: 'C:/Program Files', 'PROGRAMFILES(X86)': 'C:/Program Files (x86)' }, 'win32', exists)).toBe(
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    )
  })

  it('finds Chrome on macOS and Linux too', () => {
    expect(findChrome({}, 'darwin', (p) => p.startsWith('/Applications'))).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    expect(findChrome({}, 'linux', (p) => p === '/usr/bin/google-chrome')).toBe('/usr/bin/google-chrome')
  })

  it('gives null when Chrome is not installed', () => {
    expect(findChrome({}, 'win32', none)).toBeNull()
  })
})

describe('what it starts and prints', () => {
  it('starts Chrome on the audit profile with the remote-control port', () => {
    expect(chromeArgs('C:/repo/backend/.audit-chrome-profile', 9222)).toEqual([
      '--remote-debugging-port=9222',
      '--user-data-dir=C:/repo/backend/.audit-chrome-profile',
      '--no-first-run',
      '--no-default-browser-check',
    ])
  })

  it('prints exactly the two settings for backend/.env', () => {
    expect(envLines(9222)).toEqual(['BROWSER_WS_ENDPOINT=http://127.0.0.1:9222', 'BROWSER_OWN_CHROME=on'])
  })
})
