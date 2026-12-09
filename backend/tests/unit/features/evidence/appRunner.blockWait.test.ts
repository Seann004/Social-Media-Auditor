import { afterEach, describe, expect, it } from 'vitest'
import { blockWaitSetting } from '../../../../src/features/evidence/appRunner.js'
import { APP_BLOCK_POLL_MS, APP_BLOCK_WAIT_MS } from '../../../../src/features/evidence/config.js'

/** The runner waits at a bot check only when the audit runs in the auditor's own Chrome. */
const saved = { endpoint: process.env.BROWSER_WS_ENDPOINT, own: process.env.BROWSER_OWN_CHROME }

afterEach(() => {
  if (saved.endpoint === undefined) delete process.env.BROWSER_WS_ENDPOINT
  else process.env.BROWSER_WS_ENDPOINT = saved.endpoint
  if (saved.own === undefined) delete process.env.BROWSER_OWN_CHROME
  else process.env.BROWSER_OWN_CHROME = saved.own
})

describe('blockWaitSetting', () => {
  it('waits up to 5 minutes in own-Chrome mode, time to fetch an emailed code', () => {
    process.env.BROWSER_WS_ENDPOINT = 'http://127.0.0.1:9222'
    process.env.BROWSER_OWN_CHROME = 'on'
    expect(blockWaitSetting()).toEqual({ maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS })
    expect(APP_BLOCK_WAIT_MS).toBe(300_000)
  })

  it('does not wait otherwise', () => {
    delete process.env.BROWSER_WS_ENDPOINT
    delete process.env.BROWSER_OWN_CHROME
    expect(blockWaitSetting()).toBeUndefined()
  })
})
