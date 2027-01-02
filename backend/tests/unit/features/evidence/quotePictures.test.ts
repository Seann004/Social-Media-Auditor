import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auditMemoryOf } from '../../../../src/features/evidence/appAuditItem.js'
import { createSessionPool, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import { createSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import type { AppSource } from '../../../../src/features/evidence/appTypes.js'
import type { HighlightOptions } from '../../../../src/features/evidence/highlight.js'
import { agentAccountOf } from '../../../../src/features/evidence/loginKind.js'
import { hasRoomForPicture, pictureScreens, pictureTheRest, wordsToShow } from '../../../../src/features/evidence/quotePictures.js'
import type { EvidenceRun, Suggestion } from '../../../../src/features/evidence/types.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { connectAccount } from '../../../fixtures/connectedAccounts.js'
import { createJudgeKit, type JudgeKit } from '../../../fixtures/judgeKit.js'
import { item } from '../../../fixtures/runnerWorld.js'
import { finishedSaving, saveHelpPage, savePages } from '../../../fixtures/savedScreens.js'

/** A stored quote gets a picture of its own words, from its page opened again. */
const WORDS = 'Hide posts that contain words you choose.'
const HELP = 'New teen accounts start as private accounts.'

let world: AppWorld
let kit: JudgeKit
let saving: EvidenceRun
let app: AppSource
let pool: AppSessionPool
let highlights: ReturnType<typeof vi.fn<(opts: HighlightOptions) => Promise<Map<string, Buffer>>>>

beforeEach(async () => {
  world = await startAppWorld()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  kit = await createJudgeKit([item('i1', 'Safety', 'Can a teenager hide posts?')])
  app = await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/landing`, loginDomains: [] }, null)
  await kit.appRepo.addTestAccount(world.teen)
  await connectAccount(world, kit.appRepo, world.teen)
  saving = await finishedSaving(kit, { app, who: [world.teen] })
  const signIns = createSignInStore({ repo: kit.appRepo, key: world.secretKey, projectId: PROJECT_ID, app })
  pool = createSessionPool({ browser: world.browser, baseGuard: world.baseGuard, app, accounts: [world.teen], secretKey: world.secretKey, signal: world.abort.signal, aborted: world.aborted, signIns })
  highlights = vi.fn(async (opts: HighlightOptions) => new Map(opts.quotes.map((q) => [q, Buffer.from('a close-up')])))
})
afterEach(async () => {
  await pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

const screen = async (at: string, text: string): Promise<string> => (await savePages(kit, saving.id, world.teen, [{ at: `${world.social.url}${at}`, title: at, texts: [text] }]))[0]?.pageId as string

const stored = (quotes: readonly { pageId: string; text: string; verified?: boolean }[], itemId = 'i1'): Promise<Suggestion> =>
  kit.repo.addSuggestion({
    runId: kit.run.id, projectId: PROJECT_ID, itemId, suggestedResult: 'yes', reason: 'It says so.', confidence: 'high', flags: [], passageIdsSent: [], source: 'app', originSuggestionId: null,
    quotes: quotes.map((q) => ({ passageId: null, pageId: q.pageId, quoteText: q.text, verified: q.verified ?? true, highlightScreenshotPath: null })),
  })

async function picture(answer: Suggestion, connected = true): Promise<(string | null)[]> {
  const ctx = { ...kit.ctx, browser: async () => world.browser, deps: { ...kit.ctx.deps, guard: world.baseGuard, highlights } }
  const memory = await auditMemoryOf(ctx, kit.appRepo, { source: app, accounts: [world.teen] }, 'The app')
  const setup = { appRepo: kit.appRepo, pool, source: app, agents: [agentAccountOf(world.teen)], connected: new Set(connected ? [world.teen.id] : []) }
  const taken = await pictureScreens(ctx, setup, answer, memory, new Map())
  const now = await kit.repo.getSuggestion(answer.id)
  await pictureTheRest(ctx, setup, now === null ? [] : [now], memory, taken)
  return ((await kit.repo.getSuggestion(answer.id))?.quotes ?? []).map((q) => q.highlightScreenshotPath)
}

describe('the pictures of an answer', () => {
  it('opens the saved screen again, and keeps a picture of the quoted words with the stored quote', async () => {
    const [path] = await picture(await stored([{ pageId: await screen('/filters', WORDS), text: WORDS }]))
    expect(path).toContain(`${PROJECT_ID}/${kit.run.id}/`)
    expect(highlights).not.toHaveBeenCalled()
  })

  it('takes one for every quote of an answer, not for the first two only', async () => {
    const pageId = await screen('/filters', WORDS)
    const paths = await picture(await stored(['Hide posts that contain', 'posts that contain words', 'contain words you choose.'].map((text) => ({ pageId, text }))))
    expect(paths.every((p) => p !== null)).toBe(true)
  })

  /** As an app does in the evening: a page over everything, until its one button is pressed in this session. */
  function coverTheApp(button: string): void {
    const open = pool.open.bind(pool)
    vi.spyOn(pool, 'open').mockImplementation(async (id) => {
      const session = await open(id)
      const gotoInApp: typeof session.gotoInApp = async (url) => {
        const went = await session.gotoInApp(url)
        await session.page.evaluate((name) => {
          if (sessionStorage.getItem('rested') !== null) return
          const cover = document.createElement('div')
          cover.setAttribute('role', 'dialog')
          cover.setAttribute('aria-modal', 'true')
          cover.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;color:#fff'
          cover.innerHTML = `<h2>Sleep hours</h2><p>Unwind for a good night.</p><button type="button">${name}</button>`
          cover.querySelector('button')?.addEventListener('click', () => (sessionStorage.setItem('rested', '1'), cover.remove()))
          document.body.append(cover)
        }, button)
        return went
      }
      return { ...session, gotoInApp }
    })
  }

  it('goes past a page that covers the app and only asks to take a break', async () => {
    const pageId = await screen('/filters', WORDS)
    highlights.mockResolvedValue(new Map())
    coverTheApp('Return for now')
    expect(await picture(await stored([{ pageId, text: WORDS }]))).toEqual([expect.any(String)])
  })

  it('never agrees to anything to get past a page', async () => {
    const pageId = await screen('/filters', WORDS)
    highlights.mockResolvedValue(new Map())
    coverTheApp('OK')
    expect(await picture(await stored([{ pageId, text: WORDS }]))).toEqual([null])
  })

  it('shows a switch by its name', async () => {
    const [path] = await picture(await stored([{ pageId: await screen('/settings/notifications', 'x'), text: 'e4 switch "Notifications" [on]' }]))
    expect(path).not.toBeNull()
  })

  it('takes a help page as anyone sees it, not in the app', async () => {
    const pageId = await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/teens', texts: [HELP] })
    const open = vi.spyOn(pool, 'open')
    const [path] = await picture(await stored([{ pageId, text: HELP }]))
    expect(path).not.toBeNull()
    expect(highlights.mock.calls[0]?.[0]).toMatchObject({ pageUrl: 'https://help.app.test/teens', quotes: [HELP] })
    expect(open).not.toHaveBeenCalled()
  })

  it('takes the rules of the app without the app, also when they were read in it', async () => {
    const pageId = await screen('/legal/privacy-policy', HELP)
    const open = vi.spyOn(pool, 'open')
    expect(await picture(await stored([{ pageId, text: HELP }]))).toEqual([expect.any(String)])
    expect(highlights).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
  })

  it('gives an answer that was stored again the pictures it had', async () => {
    const pageId = await screen('/filters', WORDS)
    const first = await stored([{ pageId, text: WORDS }])
    const second = await stored([{ pageId, text: WORDS }], 'i2')
    const ctx = { ...kit.ctx, browser: async () => world.browser, deps: { ...kit.ctx.deps, guard: world.baseGuard, highlights } }
    const memory = await auditMemoryOf(ctx, kit.appRepo, { source: app, accounts: [world.teen] }, 'The app')
    const setup = { appRepo: kit.appRepo, pool, source: app, agents: [agentAccountOf(world.teen)], connected: new Set([world.teen.id]) }
    const taken = await pictureScreens(ctx, setup, first, memory, new Map())
    await pictureTheRest(ctx, setup, [second], memory, taken)
    const pathOf = async (id: string) => (await kit.repo.getSuggestion(id))?.quotes[0]?.highlightScreenshotPath
    expect(await pathOf(second.id)).toBe(await pathOf(first.id))
    expect(highlights).not.toHaveBeenCalled()
  })

  it('opens a public page once more when it was not drawn in time', async () => {
    highlights.mockResolvedValueOnce(new Map())
    const pageId = await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/teens', texts: [HELP] })
    expect(await picture(await stored([{ pageId, text: HELP }]))).toEqual([expect.any(String)])
    expect(highlights).toHaveBeenCalledTimes(2)
  })

  it('takes none when the page no longer says so, the quote was not found, or its account is not connected', async () => {
    const pageId = await screen('/filters', 'Posts with bad words are always hidden.')
    highlights.mockResolvedValue(new Map())
    expect(await picture(await stored([{ pageId, text: 'Posts with bad words are always hidden.' }]))).toEqual([null])
    expect(await picture(await stored([{ pageId, text: WORDS, verified: false }], 'i2'))).toEqual([null])
    expect(await picture(await stored([{ pageId, text: WORDS }], 'i3'), false)).toEqual([null])
  })

  it('keeps the answer as it is when a picture cannot be saved', async () => {
    const answer = await stored([{ pageId: await screen('/filters', WORDS), text: WORDS }])
    vi.spyOn(kit.ctx.deps.screenshots, 'upload').mockRejectedValue(new Error('storage is away'))
    expect(await picture(answer)).toEqual([null])
  })
})

describe('hasRoomForPicture', () => {
  it('says no once most of the memory is in use, and yes where there is no limit', async () => {
    expect(await hasRoomForPicture(async () => ({ usedMb: 528, limitMb: 954 }))).toBe(true)
    expect(await hasRoomForPicture(async () => ({ usedMb: 700, limitMb: 954 }))).toBe(false)
    expect(await hasRoomForPicture(async () => null)).toBe(true)
  })
})

describe('wordsToShow', () => {
  it('gives the words a person sees of a control, and a sentence as it is', () => {
    expect(wordsToShow('switch "Targeted ads" [on]')).toBe('Targeted ads')
    expect(wordsToShow('e18 switch "Targeted ads" [on] e19 switch "Off-app activity" [on]')).toBe('Targeted ads')
    expect(wordsToShow('We call this "metadata" here.')).toBe('We call this "metadata" here.')
  })
})
