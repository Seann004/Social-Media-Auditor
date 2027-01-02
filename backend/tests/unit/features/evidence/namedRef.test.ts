import { describe, expect, it } from 'vitest'
import { withNamedRef } from '../../../../src/features/evidence/namedRef.js'
import type { AppElement } from '../../../../src/features/evidence/appTypes.js'

const control = (ref: string, role: string, name: string): AppElement => ({ ref, role, name }) as AppElement
const view = { elements: [control('e8', 'tab', 'Manage account'), control('e9', 'tab', 'Privacy'), control('e33', 'link', 'Privacy Policy'), control('e40', 'button', 'More'), control('e41', 'button', 'More')] }

describe('an action on a control that the AI calls by its name instead of its ref', () => {
  it.each(['Privacy', ' privacy ', '"Privacy"'])('takes the ref of the only control called %s', (ref) => {
    expect(withNamedRef({ type: 'click', ref }, view)).toEqual({ type: 'click', ref: 'e9' })
  })

  it.each([
    ['is a ref on the page', 'e33'],
    ['is the name of no control', 'Direct messages'],
    ['is only part of a name', 'Manage'],
    ['is the name of two controls', 'More'],
    ['is empty', ''],
  ])('leaves it as it is when it %s', (_what, ref) => {
    const action = { type: 'click', ref } as const
    expect(withNamedRef(action, view)).toBe(action)
  })

  it('leaves an address, and an action without a page, as they are', () => {
    const open = { type: 'open_link', url: 'https://app.test/setting' } as const
    expect(withNamedRef(open, view)).toBe(open)
    const click = { type: 'click', ref: 'Privacy' } as const
    expect(withNamedRef(click, null)).toBe(click)
  })
})
