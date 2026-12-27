import { describe, expect, it } from 'vitest'
import { sendsSignIn } from '../../../../src/features/evidence/appFields.js'
import type { AppElement } from '../../../../src/features/evidence/appTypes.js'
import { button, control, passwordField, view } from '../../../fixtures/appViews.js'

/** Which click sends a log-in form. A click that only looks like one would count as a password the app refused. */

/** A button a browser would send the form with. An app that gives a button no type gets this one, whatever the button does. */
const formButton = (name: string): AppElement => control('button', name, { tag: 'button', inputType: 'submit' })
const sends = (el: AppElement, password: AppElement = passwordField, isTyped = true): boolean => sendsSignIn(el, view([password, el]), isTyped)

describe('a click that sends the log-in form', () => {
  it.each(['Log in', 'Continue', 'Entrar', 'OK', ''])('is one on the button of the form once the password is typed, whatever it is called: "%s"', (name) => {
    expect(sends(formButton(name))).toBe(true)
  })

  it('is none on such a button before the password is typed', () => {
    expect(sends(formButton('Entrar'), passwordField, false)).toBe(false)
  })

  it('is none on a button that sends nothing, or that belongs to another form', () => {
    expect(sends(button('Entrar'))).toBe(false)
    expect(sends({ ...formButton('Search'), groupId: 'search' })).toBe(false)
  })

  it.each([
    ['Password', 'Show password'],
    ['Password', 'Forgot password?'],
    ['Your password', 'Hide password'],
    ['Kata laluan', 'Papar kata laluan'],
    ['Contraseña:', 'Mostrar contraseña'],
  ])('is none on a button about the password itself: a box "%s" with "%s"', (label, name) => {
    expect(sends(formButton(name), { ...passwordField, name: label })).toBe(false)
  })

  it('is none on a button that signs in with another service', () => {
    expect(sends(formButton('Continue with Google'))).toBe(false)
  })
})
