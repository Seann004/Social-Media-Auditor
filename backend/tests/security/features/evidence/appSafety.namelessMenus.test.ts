import { describe, expect, it } from 'vitest'
import { checkAction } from '../../../../src/features/evidence/appSafety.js'
import { allowed, CLICK, CTX, one } from '../../../../src/features/evidence/appSafetyTestKit.js'

const HOME = { url: 'https://app.test/home' }

describe('a button with no name', () => {
  it('is allowed when the page marks it as opening a menu', () => {
    allowed(CLICK, one('', { state: { opensPopup: true } }, HOME))
  })

  it.each([false, true])('is allowed when the page marks it as expandable (expanded: %s)', (expanded) => {
    allowed(CLICK, one('', { state: { expanded } }, HOME))
  })

  it.each(['textbox', 'combobox', 'searchbox'])('is refused when it is a nameless %s, even if marked as expandable', (role) => {
    expect(checkAction(CLICK, one('', { role, state: { expanded: false } }, HOME), CTX).allowed).toBe(false)
    expect(checkAction(CLICK, one('', { role, state: { opensPopup: true } }, HOME), CTX).allowed).toBe(false)
  })

  it('is still refused as a plain button', () => {
    const verdict = checkAction(CLICK, one('', {}, HOME), CTX)
    expect(verdict).toMatchObject({ allowed: false })
    expect(verdict.allowed ? '' : verdict.reason).toBe('Cannot tell what this button submits, so it is not pressed.')
  })
})

describe('a button named only by its test id', () => {
  it.each(['send message', 'delete post'])('is refused when that name is a final action ("%s")', (name) => {
    expect(checkAction(CLICK, one(name, {}, HOME), CTX).allowed).toBe(false)
    expect(checkAction(CLICK, one(name, { state: { opensPopup: true } }, HOME), CTX).allowed).toBe(false)
  })
})
