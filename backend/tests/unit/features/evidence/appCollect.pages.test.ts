import { describe, expect, it } from 'vitest'
import { collectStateOf, mainPagesOf, markOf, type CollectState } from '../../../../src/features/evidence/appCollect.js'
import type { AppElement, AppView } from '../../../../src/features/evidence/appTypes.js'
import { APP_RUN_TIMEOUT_MS } from '../../../../src/features/evidence/config.js'
import { runTimeoutMsOf } from '../../../../src/features/evidence/runStart.js'
import { control, view } from '../../../fixtures/appViews.js'

/** Which pages outside the settings are opened after an account's settings walk, and what a run keeps of its progress. */
const APP = { appUrl: 'https://www.app.test/start', handles: ['teen15'] }
const to = (name: string, href: string): AppElement => control('link', name, { href })
const page = (path: string, links: AppElement[]): AppView => view(links, { url: `https://www.app.test${path}` })
/** Two settings pages that show the same links, as an app's menu does. */
const onTwoPages = (...links: AppElement[]): AppView[] => [page('/settings/privacy', links), page('/settings/alerts', links)]
const mainPages = (views: AppView[], opened: string[] = [], max?: number): string[] => mainPagesOf(views, new Set(opened), APP, max)

describe('the main pages of an app', () => {
  it('are the ones that two pages link to, not those only one links to', () => {
    const explore = to('Explore', 'https://www.app.test/explore')
    expect(mainPages([page('/settings/privacy', [explore, to('Reels', 'https://www.app.test/reels')]), page('/settings/alerts', [explore])])).toEqual(['https://www.app.test/explore'])
  })

  it('are not found by reading one page twice', () => {
    const links = [to('Explore', 'https://www.app.test/explore')]
    expect(mainPages([page('/settings/privacy?a=1', links), page('/settings/privacy?a=2', links)])).toEqual([])
  })

  it('are each opened once, whatever follows the path, at the address seen first', () => {
    const views = [page('/settings/privacy', [to('Explore', '/explore?from=a'), to('Discover', '/explore#top')]), page('/settings/alerts', [to('Explore', '/explore?from=b')])]
    expect(mainPages(views)).toEqual(['https://www.app.test/explore?from=a'])
  })

  it('come in the order they were seen, and at most 15 of them', () => {
    const links = Array.from({ length: 20 }, (_, i) => to(`Place ${i}`, `https://www.app.test/place-${i}`))
    expect(mainPages(onTwoPages(...links))).toEqual(links.slice(0, 15).map((el) => el.href))
    expect(mainPages(onTwoPages(...links), [], 2)).toEqual(links.slice(0, 2).map((el) => el.href))
  })

  it('leave out what the walk has opened already', () => {
    expect(mainPages(onTwoPages(to('Explore', 'https://www.app.test/explore'), to('Reels', 'https://www.app.test/reels')), ['/explore'])).toEqual(['https://www.app.test/reels'])
  })

  it.each([
    ['logs out', 'Log out', 'https://www.app.test/bye'],
    ['logs out by its address', 'Goodbye', 'https://www.app.test/logout'],
    ['deletes the account', 'Delete account', 'https://www.app.test/farewell'],
    ['does something when opened', 'Quiet', 'https://www.app.test/mode?action=delete'],
    ['is on another site', 'Partner', 'https://partner.test/explore'],
    ['asks for a security code', 'Security', 'https://www.app.test/protect'],
    ['asks for one by its address', 'Protection', 'https://www.app.test/two-factor'],
    ['is the start page', 'Start', 'https://www.app.test/start'],
    ['is the front page', 'Home', 'https://www.app.test/'],
    ['names no place', 'Learn more', 'https://www.app.test/about-us'],
    ['logs in', 'Log in', 'https://www.app.test/enter'],
    ['is the log-in', 'Switch', 'https://www.app.test/login/switch'],
    ['is a help page, read later', 'Help Center', 'https://www.app.test/help'],
    ["is somebody's page", 'Sam', 'https://www.app.test/@stranger'],
    ['names somebody', '@stranger', 'https://www.app.test/stranger'],
    ['is no web page', 'Write to us', 'mailto:team@app.test'],
    ['has no address', 'Broken', 'https://'],
  ])('never include one that %s', (_what, name, href) => {
    expect(mainPages(onTwoPages(to(name, href), to('Explore', 'https://www.app.test/explore')))).toEqual(['https://www.app.test/explore'])
  })

  it("include the account's own page", () => {
    const links = [to('Profile', 'https://www.app.test/@Teen15'), to('@teen15', 'https://www.app.test/me')]
    expect(mainPages(onTwoPages(...links))).toEqual(['https://www.app.test/@Teen15', 'https://www.app.test/me'])
  })
})

describe('the time a turn may take', () => {
  it('is an hour for saving screens, and as before for a check', () => {
    expect(runTimeoutMsOf({ source: 'app', kind: 'collect' })).toBe(3_600_000)
    expect(runTimeoutMsOf({ source: 'app', kind: 'audit' })).toBe(5_400_000)
    expect(runTimeoutMsOf({ source: 'app', kind: 'check' })).toBe(APP_RUN_TIMEOUT_MS)
  })
})

describe('the mark that saved screens carry', () => {
  const TEEN = { id: 'a-1', loginName: 'teen.login@example.test', ageGroup: 'under_18', age: 15 } as const

  it('is the same for the same login and app, however the app is written', () => {
    const mark = markOf(TEEN, { appUrl: 'https://www.app.test/start' })
    expect(markOf({ ...TEEN }, { appUrl: 'https://app.test' })).toBe(mark)
    expect(markOf(TEEN, { appUrl: 'https://other.test' })).not.toBe(mark)
  })

  it('tells nobody the login name', () => {
    expect(markOf(TEEN, { appUrl: 'https://app.test' })).toMatch(/^[0-9a-f]{16}$/)
  })
})

describe('the progress a run keeps', () => {
  const EMPTY: CollectState = { walked: [], walking: null, tries: {}, swept: [], helpLinks: [], helpRead: false, notes: {}, marks: {} }

  it('starts empty', () => {
    expect(collectStateOf({ jobState: null })).toEqual(EMPTY)
  })

  it('is read back as it was stored', () => {
    const state: CollectState = {
      walked: ['a-1'],
      walking: 'a-2',
      tries: { 'a-2': 1 },
      swept: ['a-1|/settings/privacy', 'a-1|/settings#tab:alerts'],
      helpLinks: [{ name: 'Help Center', url: 'https://help.app.test/' }],
      helpRead: true,
      notes: { 'a-1': 'Teen 15: the page is a bot check.' },
      marks: { 'a-1': '0123456789abcdef' },
    }
    expect(collectStateOf({ jobState: JSON.parse(JSON.stringify(state)) as Record<string, unknown> })).toEqual(state)
  })

  it.each([
    ['another kind of job', { stage: 'items', items: {} }],
    ['a broken one', { ...EMPTY, walked: 'a-1' }],
  ])('starts again from what it can not read: %s', (_what, jobState) => {
    expect(collectStateOf({ jobState })).toEqual(EMPTY)
  })
})
