import { afterEach, describe, expect, it } from 'vitest'
import { blockWaitSetting } from '../../../../src/features/evidence/appRunner.js'
import { APP_BLOCK_POLL_MS, APP_BLOCK_WAIT_MS } from '../../../../src/features/evidence/config.js'

/** The runner waits at a bot check in every mode: in the auditor's own Chrome, or for the live view in website runs. */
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
    expect(blockWaitSetting()).toEqual({ maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS, where: 'own_chrome' })
    expect(APP_BLOCK_WAIT_MS).toBe(300_000)
  })

  it('waits for the live view in website runs, for the same 5 minutes', () => {
    delete process.env.BROWSER_WS_ENDPOINT
    delete process.env.BROWSER_OWN_CHROME
    expect(blockWaitSetting()).toEqual({ maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS, where: 'live_view' })
  })
})
