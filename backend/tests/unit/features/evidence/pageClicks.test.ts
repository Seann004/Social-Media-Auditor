import { describe, expect, it } from 'vitest'
import { clicksFromStart, clicksToLinked, type ClickStep } from '../../../../src/features/evidence/pageClicks.js'

const SWITCH = { type: 'switch_account', account: 'Teen' } as const
const click = (ref: string) => ({ type: 'click', ref }) as const
type Made = Omit<ClickStep, 'runId' | 'position'> & Partial<Pick<ClickStep, 'runId' | 'position'>>
/** A step whose page is called `pageId`. */
const step = (pageId: string, action: ClickStep['action'], controls: string[] = [], over: Partial<ClickStep> = {}): Made => ({ pageId, accountId: 'a', address: `https://app.test/${pageId}`, isStart: false, action, done: true, itemId: null, outline: controls.join('\n'), ...over })
const start = (pageId: string, controls: string[]): Made => step(pageId, SWITCH, controls, { isStart: true })
/** The steps as one run records them, one after the other. */
const count = (...steps: Made[]): Record<string, number> => Object.fromEntries(clicksFromStart(steps.map((s, i) => ({ runId: 'r', position: i + 1, ...s }))))
const HOME = ['e1 button "Menu" [collapsed]', 'e2 link "Privacy"']

describe('how many clicks a page is from the start', () => {
  it('counts the links, menus and tabs on the way', () => {
    expect(
      count(
        start('home', HOME),
        step('menu', click('e1'), ['e1 button "Menu" [expanded]', 'e5 link "Settings"']),
        step('settings', click('e5'), ['e1 tab "Account" [selected]', 'e2 tab "Privacy"']),
        step('tab', click('e2')),
      ),
    ).toEqual({ home: 0, menu: 1, settings: 2, tab: 3 })
  })

  it('does not take another link of the same name for the same link', () => {
    const found = count(start('home', HOME), step('menu', click('e1'), ['e5 link "Settings"']), step('settings', click('e5'), ['e9 link "Privacy"']), step('own', click('e9')))
    expect(found.own).toBe(3)
  })

  it('gives no number for a page that was opened by its address, nor for what was reached from there', () => {
    expect(count(start('home', HOME), step('settings', { type: 'open_link', url: 'https://app.test/settings' }, ['e4 link "Blocked"']), step('blocked', click('e4')))).toEqual({ home: 0 })
  })

  it('gives none for a screen an account was taken up again on, wherever it had been left', () => {
    expect(count(start('home', HOME), step('left', SWITCH, ['e4 link "Blocked"']), step('blocked', click('e4')))).toEqual({ home: 0 })
  })

  it.each([
    ['a step is missing', { position: 5 }],
    ['it is of another run', { runId: 'other', position: 2 }],
    ['it is of another item', { itemId: 'i2' }],
    ['it is another account\'s', { accountId: 'b' }],
    ['the step failed', { done: false }],
  ])('gives none when %s: the screen that was clicked on is not known', (_why, over) => {
    expect(count(start('home', HOME), step('privacy', click('e2'), [], over))).toEqual({ home: 0 })
  })

  it('gives none after a step that failed, which may have changed the screen', () => {
    expect(count(start('home', HOME), step('menu', click('e1'), ['e5 link "Settings"'], { done: false }), step('settings', click('e5')))).toEqual({ home: 0 })
  })

  describe('by where the links of a screen lead', () => {
    const at = (path: string): Partial<ClickStep> => ({ address: `https://app.test${path}` })
    const open = (path: string): ClickStep['action'] => ({ type: 'open_link', url: `https://app.test${path}` })
    const MENU = ['e1 button "Menu" [expanded]', 'e5 link "Settings" → https://app.test/setting']

    it('counts a page that was opened by its address from the closest screen that links to it', () => {
      const found = count(
        start('home', ['e1 button "Menu" [collapsed]', 'e9 link "Policy" → https://app.test/legal']),
        step('menu', click('e1'), MENU),
        step('settings', open('/setting'), ['e2 tab "Privacy"', 'e3 link "Policy" → https://app.test/legal'], at('/setting?from=menu')),
        step('tab', click('e2'), ['e3 link "Policy" → https://app.test/legal'], at('/setting')),
        step('policy', click('e3'), [], at('/legal')),
      )
      expect(found).toEqual({ home: 0, menu: 1, settings: 2, tab: 3, policy: 1 })
    })

    it('knows where a link leads that sends on to another address, once it was clicked', () => {
      const found = count(
        start('home', ['e9 link "Policy" → https://app.test/legal']),
        step('settings', open('/setting'), ['e3 link "Policy" → https://app.test/legal'], at('/setting')),
        step('policy', click('e3'), [], at('/legal/page/en')),
      )
      expect(found).toEqual({ home: 0, policy: 1 })
    })

    it('uses a screen that was saved later too', () => {
      expect(count(step('settings', open('/setting'), [], at('/setting')), { ...start('home', ['e5 link "Settings" → https://app.test/setting']) })).toEqual({ settings: 1, home: 0 })
    })

    it.each([
      ['its address says another part', '/setting?section=blocking', '/setting?section=blocking'],
      ['it was opened at a place on the page', '/setting#blocking', '/setting'],
    ])('does not take a deeper page for the one that is linked when %s', (_why, opened, seen) => {
      expect(count(start('home', ['e5 link "Settings" → https://app.test/setting']), step('deep', open(opened), [], at(seen)))).toEqual({ home: 0 })
    })

    it('counts nothing by links in an app whose pages all have one address', () => {
      expect(count({ ...start('home', ['e5 link "Blocking" → https://app.test/']), ...at('/') }, step('deep', open('/'), [], at('/')))).toEqual({ home: 0 })
    })

    it('learns nothing from a link that was clicked without leaving the page', () => {
      const found = count(
        start('home', ['e9 link "Policy" → https://app.test/legal']),
        step('settings', open('/setting'), ['e3 link "Policy" → https://app.test/legal'], at('/setting')),
        step('still', click('e3'), [], at('/setting')),
      )
      expect(found).toEqual({ home: 0 })
    })

    it('does not take a tab for the page it is on, nor another account\'s link for its own', () => {
      const found = count(
        start('home', ['e5 link "Settings" → https://app.test/setting']),
        step('settings', open('/setting'), ['e2 tab "Ads"'], { ...at('/setting'), accountId: 'b' }),
        step('tab', click('e2'), [], { ...at('/setting'), accountId: 'b' }),
      )
      expect(found).toEqual({ home: 0 })
    })
  })

  it('gives none for a control that the screen before did not show', () => {
    expect(count(start('home', HOME), step('odd', click('e7')))).toEqual({ home: 0 })
  })
})

describe('how many clicks the pages that screens link to are from the start', () => {
  const linked = (...steps: Made[]): Map<string, number> => {
    const recorded = steps.map((s, i) => ({ runId: 'r', position: i + 1, ...s }))
    return clicksToLinked(recorded, clicksFromStart(recorded))
  }

  it("counts one click more than the screen with the link", () => {
    expect(linked(start('home', ['e2 link "Policy" → https://app.test/legal'])).get('https://app.test/legal')).toBe(1)
  })

  it("keeps a page's own count when its table of contents links to the page itself", () => {
    const legal = { address: 'https://app.test/legal/en' }
    const found = linked(start('home', ['e2 link "Policy" → https://app.test/legal']), step('legal', click('e2'), ['e3 link "Your rights" → https://app.test/legal/en#rights'], legal))
    expect(found.get('https://app.test/legal/en')).toBe(1)
  })
})
