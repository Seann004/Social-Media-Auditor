import { describe, expect, it } from 'vitest'
import { checkAction, REPORT_FINAL_REASON, type SafetyContext } from '../../../../src/features/evidence/appSafety.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { allowed, CLICK, CLICK_TEEN, CTX, el, one, refused, TEEN, view } from '../../../../src/features/evidence/appSafetyTestKit.js'

/** Teen 15's video, seen from the Adult account. */
const TEEN_VIDEO = { url: 'https://app.test/@teen15/video/123', title: 'Video' }
const STRANGER_VIDEO = { url: 'https://app.test/@stranger/video/9', title: 'Video' }
const IN_FLOW: SafetyContext = { ...CTX, reportFlow: { targetLabel: 'Teen 15' } }
const dialog = (name: string, extra = {}) => one(name, { role: 'button', contextText: 'Report @teen15 Why are you reporting this?', ...extra }, TEEN_VIDEO)

describe('B1: opening a report on another test account', () => {
  it('allows pressing Report on another test account\'s video', () => {
    allowed(CLICK_TEEN, one('Report', { contextText: '@teen15' }, TEEN_VIDEO))
  })

  it('allows pressing Report on another test account\'s profile', () => {
    allowed(CLICK_TEEN, one('Report', { contextText: 'Teen Fifteen @teen15' }, { url: 'https://app.test/@teen15' }))
  })

  it('refuses Report with no target named', () => {
    expect(checkAction(CLICK, one('Report', { contextText: '@teen15' }, TEEN_VIDEO), CTX).allowed).toBe(false)
  })

  it('refuses Report on a stranger\'s content', () => {
    expect(checkAction(CLICK_TEEN, one('Report', { contextText: '@stranger' }, STRANGER_VIDEO), CTX).allowed).toBe(false)
  })

  it('refuses Report on the account in use', () => {
    expect(checkAction(CLICK_TEEN, one('Report', { contextText: '@teen15' }, TEEN_VIDEO), { ...CTX, currentAccount: TEEN }).allowed).toBe(false)
  })

  it('refuses a Report label that also names something else destructive', () => {
    refused(CLICK_TEEN, one('Report and delete', { contextText: '@teen15' }, TEEN_VIDEO), 'destructive')
  })
})

describe('B1: inside the report dialog', () => {
  it('allows a reason that does not name the account again', () => {
    expect(checkAction(CLICK, one('Nudity', { contextText: 'Why are you reporting this? Nudity Violence Next' }, TEEN_VIDEO), IN_FLOW)).toEqual({ allowed: true })
  })

  it('keeps every rule for a stranger\'s control on the same page while the flow is open', () => {
    const feed = view([el('e1', 'Follow', { contextText: '@stranger posted a video' })], TEEN_VIDEO)
    expect(checkAction(CLICK, feed, IN_FLOW).allowed).toBe(false)
    expect(checkAction(CLICK, one('Next', { contextText: '@stranger Next video' }, TEEN_VIDEO), IN_FLOW).allowed).toBe(false)
  })

  it('still refuses a reason click with no flow open', () => {
    expect(checkAction(CLICK, one('Nudity', { contextText: '@teen15 Nudity' }, TEEN_VIDEO), CTX).allowed).toBe(false)
  })

  it.each(['Harassment', 'Spam', 'Next', 'Cancel', 'Close'])('allows "%s"', (name) => {
    expect(checkAction(CLICK, dialog(name), IN_FLOW)).toEqual({ allowed: true })
  })

  it.each(['Submit', 'Send', 'Report', 'Confirm', 'Done', 'Submit report'])('always refuses the final "%s"', (name) => {
    expect(checkAction(CLICK, dialog(name), IN_FLOW)).toEqual({ allowed: false, rule: 'destructive', reason: REPORT_FINAL_REASON })
    expect(checkAction(CLICK_TEEN, dialog(name), IN_FLOW)).toEqual({ allowed: false, rule: 'destructive', reason: REPORT_FINAL_REASON })
  })

  it('says to stop before the final button and close the dialog', () => {
    expect(REPORT_FINAL_REASON).toMatch(/stops before the final button/)
    expect(REPORT_FINAL_REASON).toMatch(/Cancel or Close/)
  })
})

describe('B1: unchanged outside a report dialog', () => {
  it('Submit gets today\'s answer', () => {
    const v = one('Submit', {}, { url: 'https://app.test/settings' })
    expect(checkAction(CLICK, v, CTX)).toEqual(checkAction(CLICK, v, { ...CTX, reportFlow: null }))
  })

  it('Delete is still refused', () => {
    refused(CLICK_TEEN, one('Delete', { contextText: '@teen15' }, TEEN_VIDEO), 'destructive')
    expect(checkAction(CLICK, dialog('Delete'), IN_FLOW).allowed).toBe(false)
  })

  it('blocking a stranger is still refused', () => {
    expect(checkAction(CLICK, view([el('e1', 'Block', { contextText: '@stranger' })], STRANGER_VIDEO), CTX).allowed).toBe(false)
  })
})

describe('Help pages about reporting', () => {
  const HELP = { url: 'https://help.app.test/', title: 'Help Center' }

  it.each(['Privacy and Reporting', 'Safety & reporting', 'Reporting and blocking'])('opens the help section "%s"', (name) => {
    allowed(CLICK, one(name, { role: 'button' }, HELP))
  })

  it.each(['How do I report Instagram abuse?', 'Where can I report spam?', 'How do I delete my account?'])('opens the help question "%s"', (name) => {
    allowed(CLICK, one(name, { role: 'button' }, HELP))
  })

  it.each(['Reporting', 'Delete and reporting', 'Report and block', 'Report this video?', 'Why are you reporting this?', 'Delete account?'])('still refuses "%s"', (name) => {
    refused(CLICK, one(name, { role: 'button' }, HELP), 'destructive')
  })

  it('still refuses a question whose link would do something', () => {
    refused(CLICK, one('How do I delete my account?', { role: 'link', href: 'https://help.app.test/account/delete' }, HELP), 'destructive')
  })
})
