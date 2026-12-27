import { describe, expect, it, vi } from 'vitest'
import { helpPagesOfRuns, helpPassagesFor, loadHelpPages, type HelpPages } from '../../../../src/features/evidence/appHelpPages.js'
import type { AppRepository } from '../../../../src/features/evidence/appRepository.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { EvidenceRepository } from '../../../../src/features/evidence/repository.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { saveHelpPage, savePages, type SavedStores } from '../../../fixtures/savedScreens.js'

const item: AssessItem = {
  id: 'item-1',
  guidelineId: 'g-1',
  category: 'Privacy',
  name: 'Private by default',
  text: 'Accounts of users under 16 are private by default',
  helpText: null,
}

const PROJECT_ID = 'project-help'
const pageOf = (url: string, accessStatus: 'ok' | 'blocked' = 'ok') => ({
  url, finalUrl: null, httpStatus: 200, accessStatus, accessDetail: null, title: 'Help', text: 'x',
  accessibilitySnapshot: null, screenshotPath: null, contentHash: null,
})

/** A fresh repository with one run holding one help page per text; every page is a help page. */
async function helpWorld(texts: string[], urls: string[] = []): Promise<{ repo: EvidenceRepository; help: HelpPages; ids: string[] }> {
  const repo = createMemoryRepository()
  const run = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
  const ids: string[] = []
  const urlOf = new Map<string, string>()
  for (const [i, text] of texts.entries()) {
    const page = await repo.addPage(run.id, pageOf(urls[i] ?? `https://help.app.test/${i}`))
    const [passage] = await repo.addPassages(page.id, [{ position: 1, kind: 'text', text }])
    ids.push(passage.id)
    urlOf.set(page.id, page.url)
  }
  return { repo, help: { sources: [{ runId: run.id, pageIds: new Set(urlOf.keys()) }], urlOf }, ids }
}

/** An app repository whose steps point at these pages. */
const stepsOn = (pageIds: string[]): AppRepository => ({ listSteps: async () => pageIds.map((pageId) => ({ pageId })) }) as unknown as AppRepository

describe('helpPassagesFor', () => {
  it('puts the passage that answers the item first', async () => {
    const { repo, help, ids } = await helpWorld([
      'Creators can earn rewards by default for private gifts.',
      'New accounts of users under 16 are set to private by default.',
    ])
    const picked = await helpPassagesFor(repo, item, help)
    expect(picked[0]?.id).toBe(ids[1])
  })

  it('leaves out passages that share no words with the item', async () => {
    const { repo, help, ids } = await helpWorld(['Accounts under 16 are private by default.', 'Our cookie notice explains how we store browser data.'])
    const picked = await helpPassagesFor(repo, item, help)
    expect(picked.map((p) => p.id)).toEqual([ids[0]])
  })

  it('gives at most the number asked for, 10 by default', async () => {
    const { repo, help } = await helpWorld(Array.from({ length: 12 }, (_, i) => `Section ${i}: private accounts by default for users under 16.`))
    expect(await helpPassagesFor(repo, item, help)).toHaveLength(10)
    expect(await helpPassagesFor(repo, item, help, 2)).toHaveLength(2)
  })

  it('puts a passage of a page whose address names the item\'s topic above long text that shares only common words', async () => {
    const csam: AssessItem = { ...item, name: null, text: 'Does the policy say the platform uses tools to detect child sexual exploitation material?' }
    const { repo, help, ids } = await helpWorld(
      [
        'We use tools, systems and teams to detect misuse of the platform, and our policy explains the material we may remove.',
        'We remove content that sexually exploits or endangers children, and report it.',
      ],
      ['https://help.app.test/terms', 'https://centre.app.test/policies/child-sexual-exploitation/'],
    )
    expect((await helpPassagesFor(repo, csam, help))[0]?.id).toBe(ids[1])
  })

  it('gives at most 2 passages of one page, so one long policy does not fill the list', async () => {
    const repo = createMemoryRepository()
    const run = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    const policy = await repo.addPage(run.id, pageOf('https://help.app.test/policy'))
    await repo.addPassages(policy.id, Array.from({ length: 8 }, (_, i) => ({ position: i + 1, kind: 'text' as const, text: `Part ${i}: accounts of users under 16 are private by default.` })))
    const teen = await repo.addPage(run.id, pageOf('https://help.app.test/teen'))
    const [teenPassage] = await repo.addPassages(teen.id, [{ position: 1, kind: 'text', text: 'Teens under 16 get private accounts.' }])
    const help: HelpPages = { sources: [{ runId: run.id, pageIds: new Set([policy.id, teen.id]) }], urlOf: new Map([[policy.id, policy.url], [teen.id, teen.url]]) }
    const picked = await helpPassagesFor(repo, item, help)
    expect(picked.filter((p) => p.pageId === policy.id)).toHaveLength(2)
    expect(picked.map((p) => p.id)).toContain(teenPassage.id)
  })

  it('gives nothing when there are no help passages', async () => {
    const { repo, help } = await helpWorld([])
    expect(await helpPassagesFor(repo, item, help)).toEqual([])
  })

  it('still finds the help passage when many step pages of the same run match the item better', async () => {
    const { repo, help, ids } = await helpWorld(['Under 16 accounts are private.'])
    const runId = help.sources[0].runId
    for (let i = 0; i < 40; i++) {
      const step = await repo.addPage(runId, pageOf(`https://app.test/step-${i}`))
      await repo.addPassages(step.id, [{ position: 1, kind: 'text', text: `Accounts of users under 16 private by default: settings view ${i}.` }])
    }
    expect((await helpPassagesFor(repo, item, help)).map((p) => p.id)).toEqual([ids[0]])
  })

  it('never gives a passage of a page that is not a help page, even in the same run', async () => {
    const { repo, help, ids } = await helpWorld(['Accounts under 16 are private by default.', 'Users under 16 have private accounts by default.'])
    const [firstPage] = [...help.sources[0].pageIds]
    const onlyFirst: HelpPages = { ...help, sources: [{ ...help.sources[0], pageIds: new Set([firstPage]) }] }
    expect((await helpPassagesFor(repo, item, onlyFirst)).map((p) => p.id)).toEqual([ids[0]])
  })
})

describe('loadHelpPages', () => {
  it('reads the opened pages of the latest finished pages run, with their addresses', async () => {
    const repo = createMemoryRepository()
    const run = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    const help = await repo.addPage(run.id, pageOf('https://help.app.test/privacy'))
    const blocked = await repo.addPage(run.id, pageOf('https://help.app.test/blocked', 'blocked'))
    await repo.updateRun(run.id, { status: 'completed' })
    const appRun = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })

    const loaded = await loadHelpPages(repo, stepsOn([]), PROJECT_ID, appRun.id)
    expect(loaded?.sources).toEqual([{ runId: run.id, pageIds: new Set([help.id]) }])
    expect(loaded?.urlOf.get(help.id)).toBe('https://help.app.test/privacy')
    expect(loaded?.urlOf.has(blocked.id)).toBe(false)
  })

  it('takes the app run’s own pages that no step points to as help pages', async () => {
    const repo = createMemoryRepository()
    const appRun = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    const step = await repo.addPage(appRun.id, pageOf('https://app.test/settings'))
    const found = await repo.addPage(appRun.id, pageOf('https://help.app.test/teen-accounts'))

    const loaded = await loadHelpPages(repo, stepsOn([step.id]), PROJECT_ID, appRun.id)
    expect(loaded?.sources).toEqual([{ runId: appRun.id, pageIds: new Set([found.id]) }])
    expect(loaded?.urlOf.get(found.id)).toBe('https://help.app.test/teen-accounts')
  })

  it('does not take an extra copy of an app screen that a step shows as a help page', async () => {
    const repo = createMemoryRepository()
    const appRun = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    const step = await repo.addPage(appRun.id, pageOf('https://app.test/direct/inbox/'))
    await repo.addPage(appRun.id, pageOf('https://app.test/direct/inbox/'))
    const found = await repo.addPage(appRun.id, pageOf('https://help.app.test/teen-accounts'))

    const loaded = await loadHelpPages(repo, stepsOn([step.id]), PROJECT_ID, appRun.id)
    expect(loaded?.sources).toEqual([{ runId: appRun.id, pageIds: new Set([found.id]) }])
  })

  it('gives nothing when the app run found none and the project has no finished pages run', async () => {
    const repo = createMemoryRepository()
    const running = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    await repo.addPage(running.id, pageOf('https://help.app.test/privacy'))
    const appRun = await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    const step = await repo.addPage(appRun.id, pageOf('https://app.test/home'))
    expect(await loadHelpPages(repo, stepsOn([step.id]), PROJECT_ID, appRun.id)).toBeUndefined()
  })
})

describe('helpPagesOfRuns', () => {
  const TEEN = { id: 'teen', label: 'Teen 15' }
  const world = (): SavedStores => ({ repo: createMemoryRepository(), appRepo: createMemoryAppRepository() })
  const aSaving = async ({ repo }: SavedStores): Promise<string> => (await repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all', source: 'app', kind: 'collect' })).id

  it('reads the help pages of every given run, and never a page of the app itself', async () => {
    const stores = world()
    const [older, newer] = [await aSaving(stores), await aSaving(stores)]
    await savePages(stores, older, TEEN, [{ at: '/settings/privacy' }])
    const limits = await saveHelpPage(stores, older, { at: 'https://help.app.test/limits' })
    await savePages(stores, newer, TEEN, [{ at: '/settings/alerts' }])
    // An extra copy of a screen, and one that the other run's walk opened, are the app's own too.
    await saveHelpPage(stores, newer, { at: '/settings/alerts' })
    await saveHelpPage(stores, newer, { at: '/settings/privacy' })
    const teens = await saveHelpPage(stores, newer, { at: 'https://help.app.test/teens' })

    const help = await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [newer, older])
    expect(help?.sources).toEqual([{ runId: newer, pageIds: new Set([teens]) }, { runId: older, pageIds: new Set([limits]) }])
    expect([...(help?.urlOf ?? [])]).toEqual([[teens, 'https://help.app.test/teens'], [limits, 'https://help.app.test/limits']])
  })

  it('takes no screen of the app whose step was never recorded, since the server stopped in between', async () => {
    const stores = world()
    const saving = await aSaving(stores)
    // As recordStep stores a screen: without an HTTP status.
    await stores.repo.addPage(saving, { ...pageOf('https://app.test/family'), httpStatus: null })
    expect(await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [saving])).toBeUndefined()
    const help = await saveHelpPage(stores, saving, { at: 'https://help.app.test/teens' })
    expect((await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [saving]))?.sources).toEqual([{ runId: saving, pageIds: new Set([help]) }])
  })

  it('takes the newest copy of a page that several runs read, however its link was followed', async () => {
    const stores = world()
    const [older, newer] = [await aSaving(stores), await aSaving(stores)]
    await saveHelpPage(stores, older, { at: 'https://help.app.test/teens?helpref=menu' })
    const kept = await saveHelpPage(stores, newer, { at: 'https://help.app.test/teens' })
    expect((await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [newer, older]))?.sources).toEqual([{ runId: newer, pageIds: new Set([kept]) }])
  })

  it("adds the pages of the project's latest finished pages run, and leaves out a page that didn't load", async () => {
    const stores = world()
    const listedRun = await stores.repo.createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all' })
    const listed = await stores.repo.addPage(listedRun.id, pageOf('https://app.test/privacy-policy'))
    await stores.repo.updateRun(listedRun.id, { status: 'completed' })
    const saving = await aSaving(stores)
    await stores.repo.addPage(saving, pageOf('https://help.app.test/blocked', 'blocked'))
    expect((await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [saving]))?.sources).toEqual([{ runId: listedRun.id, pageIds: new Set([listed.id]) }])
    expect((await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, []))?.sources).toHaveLength(1)
  })

  it('reads no page whole: an audit asks for them again and again', async () => {
    const stores = world()
    const saving = await aSaving(stores)
    await saveHelpPage(stores, saving, { at: 'https://help.app.test/teens' })
    const whole = vi.spyOn(stores.repo, 'listPages')
    expect(await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [saving])).toBeDefined()
    expect(whole).not.toHaveBeenCalled()
  })

  it('gives nothing when no run has a help page', async () => {
    const stores = world()
    const saving = await aSaving(stores)
    await savePages(stores, saving, TEEN, [{ at: '/settings/privacy' }])
    expect(await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [saving])).toBeUndefined()
    expect(await helpPagesOfRuns(stores.repo, stores.appRepo, PROJECT_ID, [])).toBeUndefined()
  })
})
