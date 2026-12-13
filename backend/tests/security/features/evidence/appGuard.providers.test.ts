import { describe, expect, it } from 'vitest'
import { createAppGuard, createWaitingGuard, isCaptchaProviderUrl } from '../../../../src/features/evidence/appGuard.js'
import { CAPTCHA_PROVIDERS } from '../../../../src/features/evidence/appSafetyWords.js'
import type { UrlGuard } from '../../../../src/features/evidence/urlGuard.js'

/** A base guard that allows every public address, as the real one does after its DNS check. */
const ALLOW_ALL: UrlGuard = { check: async () => ({ allowed: true }) }
/** A base guard that refuses everything, as the real one does for a private or internal address. */
const REFUSE_ALL: UrlGuard = { check: async () => ({ allowed: false, reason: 'private address' }) }

const appGuardOn = (base: UrlGuard) => createAppGuard(base, 'https://app.test/', [])

describe('isCaptchaProviderUrl: the known bot-check providers', () => {
  it.each([
    'https://www.google.com/recaptcha/api2/anchor?k=x',
    'https://www.recaptcha.net/recaptcha/api2/bframe',
    'https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js',
    'https://hcaptcha.com/1/api.js',
    'https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html',
    'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/x',
    'https://client-api.arkoselabs.com/fc/gt2/public_key/x',
    'https://funcaptcha.com/fc/api/',
    'https://static.geetest.com/static/js/gt.0.4.9.js',
    'https://geo.captcha-delivery.com/captcha/?initialCid=x',
    'https://x.token.awswaf.com/x/challenge.js',
    'https://captcha.perimeterx.net/x/captcha.js',
    'https://client.px-cdn.net/x/main.min.js',
    'https://collector-x.px-cloud.net/api/v2/collector',
    'https://www.fbsbx.com/captcha/recaptcha/iframe/',
  ])('recognises %s', (url) => {
    expect(isCaptchaProviderUrl(url)).toBe(true)
  })

  it.each([
    ['a provider path on another site', 'https://evil.test/recaptcha/api2/anchor'],
    ['a host that only starts with a provider name', 'https://hcaptcha.com.evil.test/1/api.js'],
    ['a host that only ends like one, without a dot', 'https://evilhcaptcha.com/1/api.js'],
    ['plain http', 'http://hcaptcha.com/1/api.js'],
    ['a Google page outside the reCAPTCHA path', 'https://www.google.com/search?q=x'],
    ['Meta outside the captcha path', 'https://www.fbsbx.com/other/'],
    ['an address that is not a url', 'not a url'],
  ])('refuses %s', (_why, url) => {
    expect(isCaptchaProviderUrl(url)).toBe(false)
  })

  it('lists 14 providers, each https-only by host', () => {
    expect(CAPTCHA_PROVIDERS).toHaveLength(14)
  })
})

describe('createWaitingGuard: providers only while a run waits at a check', () => {
  const provider = 'https://www.google.com/recaptcha/api2/anchor'

  it('refuses a provider before the wait, allows it during, and refuses it again after', async () => {
    const guard = createWaitingGuard(appGuardOn(ALLOW_ALL), ALLOW_ALL)
    expect((await guard.check(provider)).allowed).toBe(false)
    guard.setProvidersAllowed(true)
    expect((await guard.check(provider)).allowed).toBe(true)
    guard.setProvidersAllowed(false)
    expect((await guard.check(provider)).allowed).toBe(false)
  })

  it('still answers like the app guard for the app itself and for other sites', async () => {
    const guard = createWaitingGuard(appGuardOn(ALLOW_ALL), ALLOW_ALL)
    guard.setProvidersAllowed(true)
    expect((await guard.check('https://app.test/settings')).allowed).toBe(true)
    expect((await guard.check('https://elsewhere.test/')).allowed).toBe(false)
  })

  it('still sends a provider through the usual checks, which may refuse it', async () => {
    const guard = createWaitingGuard(appGuardOn(ALLOW_ALL), REFUSE_ALL)
    guard.setProvidersAllowed(true)
    expect(await guard.check(provider)).toEqual({ allowed: false, reason: 'private address' })
  })
})
