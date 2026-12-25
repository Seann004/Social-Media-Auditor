import type { Browser, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { quietLogUnlessTestFails, TEST_PAGE_TIMEOUT_MS, TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startSocialApp, type SocialApp } from '../../../fixtures/socialApp.js'
import { createAppGuard } from '../../../../src/features/evidence/appGuard.js'
import { readAppView } from '../../../../src/features/evidence/appRead.js'
import type { AppView } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser, createGuardedContext, getBrowser, gotoGuarded, type GuardedContext } from '../../../../src/features/evidence/browser.js'
import { createUrlGuard, type UrlGuard } from '../../../../src/features/evidence/urlGuard.js'

/** A document's section menu drawn as list entries a script makes clickable, with no link address. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

let browser: Browser
let social: SocialApp
let guard: UrlGuard
let opened: GuardedContext
let page: Page

beforeAll(async () => {
  browser = await getBrowser()
})

afterAll(async () => {
  await closeBrowser()
})

beforeEach(async () => {
  quietLogUnlessTestFails()
  social = await startSocialApp()
  guard = createAppGuard(createUrlGuard({ allowedPrivateHosts: [`127.0.0.1:${social.port}`] }), social.url, [])
  opened = await createGuardedContext(browser, guard, { followPageRedirects: true })
  page = await opened.context.newPage()
})

afterEach(async () => {
  await opened.context.close()
  await social.close()
})

async function readGuidelines(): Promise<AppView> {
  const navigation = await gotoGuarded(page, `${social.url}/guidelines`, guard, TEST_PAGE_TIMEOUT_MS)
  expect(navigation.blockedReason).toBeNull()
  const read = await readAppView(page, null)
  await read.world.cdp.detach().catch(() => undefined)
  return read.view
}

const named = (view: AppView, name: string) => view.elements.filter((el) => el.name === name)

describe('section entries a script makes clickable', () => {
  it('offers a menu entry with a hand cursor under its own text, as a list item', async () => {
    const view = await readGuidelines()
    expect(named(view, 'Youth safety')).toEqual([expect.objectContaining({ role: 'listitem', tag: 'li', href: null })])
    expect(named(view, 'Overview')).toEqual([expect.objectContaining({ role: 'listitem' })])
  })

  it('does not offer the ordinary bullet points of the article', async () => {
    const view = await readGuidelines()
    expect(named(view, 'Be kind')).toEqual([])
    expect(named(view, 'Be safe')).toEqual([])
  })

  it('offers an entry with a link inside once, as the link', async () => {
    const view = await readGuidelines()
    expect(named(view, 'Privacy and security')).toEqual([expect.objectContaining({ role: 'link' })])
  })

  it('does not offer a hidden menu entry', async () => {
    const view = await readGuidelines()
    expect(named(view, 'Hidden section')).toEqual([])
  })

  it('offers a link with no address that a script opens, once, as a link under its own text', async () => {
    const view = await readGuidelines()
    expect(named(view, 'Youth Safety and Well-Being')).toEqual([expect.objectContaining({ role: 'link', tag: 'a', href: null })])
  })

  it('offers an entry that only has a focus position, with no hand cursor', async () => {
    const view = await readGuidelines()
    expect(named(view, 'Integrity and authenticity')).toEqual([expect.objectContaining({ role: 'listitem' })])
  })
})
