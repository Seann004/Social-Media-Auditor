/** The capture's screenshot: taken with its tab in front, since a tab behind another in a real window draws nothing. */
import { describe, expect, it, vi } from 'vitest'
import type { Page } from 'playwright'
import { takeScreenshot } from '../../../../src/features/evidence/capture.js'

describe('takeScreenshot', () => {
  it('brings the tab to the front before taking the picture', async () => {
    const calls: string[] = []
    const page = {
      bringToFront: vi.fn(async () => void calls.push('front')),
      screenshot: vi.fn(async () => (calls.push('shot'), Buffer.from('jpeg'))),
      url: () => 'https://help.app.test/',
    } as unknown as Page
    expect(await takeScreenshot(page, 1000)).toEqual(Buffer.from('jpeg'))
    expect(calls).toEqual(['front', 'shot'])
  })

  it('gives no picture, and does not throw, when the tab cannot be brought to the front', async () => {
    const page = {
      bringToFront: vi.fn(async () => { throw new Error('gone') }),
      screenshot: vi.fn(async () => Buffer.from('jpeg')),
      url: () => 'https://help.app.test/',
    } as unknown as Page
    expect(await takeScreenshot(page, 1000)).toBeNull()
  })
})
