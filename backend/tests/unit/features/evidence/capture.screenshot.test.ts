/** The capture's screenshot: taken with its tab in front, since a tab behind another in a real window draws nothing. */
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { Page } from 'playwright'
import { closeBrowser, getBrowser } from '../../../../src/features/evidence/browser.js'
import { MAX_SCREENSHOT_HEIGHT } from '../../../../src/features/evidence/config.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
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

describe('takeScreenshot of a long page', () => {
  afterAll(async () => {
    await closeBrowser()
  })

  /** The size a JPEG says it has, from its frame header. */
  function sizeOf(jpeg: Buffer): { width: number; height: number } {
    for (let at = 2; at < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) {
      const marker = jpeg[at + 1] ?? 0
      if (marker >= 0xc0 && marker <= 0xc2) return { height: jpeg.readUInt16BE(at + 5), width: jpeg.readUInt16BE(at + 7) }
    }
    throw new Error('Not a JPEG.')
  }

  async function shot(height: number): Promise<{ width: number; height: number }> {
    const page = await (await getBrowser()).newPage({ viewport: { width: 1280, height: 720 } })
    try {
      await page.setContent(`<body style="margin:0"><div style="height:${height}px">Policy</div></body>`)
      return sizeOf((await takeScreenshot(page, 10_000))!)
    } finally {
      await page.close()
    }
  }

  it('shows its top, as a picture of all of it would take half of a small server\'s memory', async () => {
    expect(await shot(30_000)).toEqual({ width: 1280, height: MAX_SCREENSHOT_HEIGHT })
  }, TEST_TIMEOUT_MS)

  it('shows the whole of a page that is shorter', async () => {
    expect(await shot(3_000)).toEqual({ width: 1280, height: 3_000 })
  }, TEST_TIMEOUT_MS)
})
