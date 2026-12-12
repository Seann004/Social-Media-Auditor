import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/** The app check must work on any app: no file of its code may name a particular app. */
const ROOT = join(__dirname, '../../../../src/features/evidence')
const APP_NAMES = /\b(tiktok|instagram|youtube|snapchat|facebook|discord|mastodon|roblox|whatsapp)\b/i
/** Lines that name outside sign-in providers (to avoid their buttons), not an app being checked. */
const SIGN_IN_PROVIDER_LINE = /google.*apple.*facebook|google\|apple\|facebook/i

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

describe('the app check names no app', () => {
  it('has no app name in any file of its code', () => {
    const hits = filesUnder(ROOT).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) => (APP_NAMES.test(line) && !SIGN_IN_PROVIDER_LINE.test(line) ? [`${relative(ROOT, file)}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])),
    )
    expect(hits).toEqual([])
  })

  it('still catches an app name on a line that is not a sign-in provider list', () => {
    expect(APP_NAMES.test('// as TikTok draws its settings') && !SIGN_IN_PROVIDER_LINE.test('// as TikTok draws its settings')).toBe(true)
  })
})
