import { randomUUID } from 'node:crypto'
import type { Notifier } from '../notifications/notifier.js'
import type { NotificationRepository } from '../notifications/repository.js'
import { knownSourceFor } from './knownSources.js'
import { isAfter, type NewsFind, type NewsQuestion, type NewsSearch } from './newsSearch.js'
import type { CheckStatus, GuidelineInfo, GuidelineSource, GuidelineVersion, TrackingRepository } from './repository.js'

export interface NewsWatch {
  /** Looks for news about each guideline that is due. Never rejects. */
  runDue(): Promise<void>
}

export interface NewsWatchDeps {
  repo: TrackingRepository
  people: Pick<NotificationRepository, 'listAdmins'>
  notifier: Notifier
  /** Null: there is no AI to search with. */
  search: NewsSearch | null
  now?: () => Date
}

interface Watched {
  guideline: GuidelineInfo
  question: Omit<NewsQuestion, 'today'>
}

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
/** Without a saved edition, only something this recent is news. */
const RECENT_MS = 180 * DAY_MS
/** The check log remembers when the last search was. Its rows start with this. */
const MARK = 'AI news search: '
/** More than a guideline gets in a week, also when its website fails every day. */
const LOOK_BACK = 50

const dayOf = (at: string | Date): string => new Date(at).toISOString().slice(0, 10)

/** The website answers the app itself, so there is no need for a search. */
function isReadable(source: GuidelineSource | null, latest: GuidelineVersion | undefined): boolean {
  return source !== null && source.lastStatus !== null && source.lastStatus !== 'failed' && latest?.origin === 'website'
}

const isKeptOut = (source: GuidelineSource | null, latest: GuidelineVersion | undefined): boolean =>
  source !== null && ((source.lastStatus === 'failed' && /refused the automated visit/i.test(source.lastDetail ?? '')) || latest?.origin === 'archive')

/**
 * Some regulators keep automated visitors out. For those guidelines an AI searches the web once a week for news of a new
 * edition. It only reads search results; an admin then downloads the document and uploads it.
 */
export function createNewsWatch({ repo, people, notifier, search, now = () => new Date() }: NewsWatchDeps): NewsWatch {
  /** Keeps a search from being paid for again when its result could not be saved. */
  const tried = new Map<string, number>()

  async function isDue(guidelineId: string): Promise<boolean> {
    const at = now().getTime()
    if (at - (tried.get(guidelineId) ?? -Infinity) < DAY_MS) return false
    const last = (await repo.listChecks(guidelineId, LOOK_BACK)).find((c) => c.detail?.startsWith(MARK))
    return !last || at - new Date(last.checkedAt).getTime() >= (last.status === 'failed' ? DAY_MS : WEEK_MS)
  }

  async function watchedOf(guideline: GuidelineInfo): Promise<Watched | null> {
    const known = knownSourceFor(guideline.guidelineName)
    const [source, [latest]] = await Promise.all([repo.getSource(guideline.guidelineId), repo.listVersions(guideline.guidelineId)])
    if (known?.refusesApps ? isReadable(source, latest) : !isKeptOut(source, latest)) return null
    if (!(await isDue(guideline.guidelineId))) return null
    const from = latest ? latest.archivedAt ?? latest.createdAt : new Date(now().getTime() - RECENT_MS)
    return {
      guideline,
      question: {
        title: known?.title ?? guideline.guidelineName,
        publisher: known?.publisher ?? null,
        address: source?.url ?? known?.url ?? null,
        webPages: known?.webPages ?? false,
        have: latest ? `${latest.label ? `${latest.label}, ` : ''}file ${latest.fileName}, saved on ${dayOf(from)}` : null,
        since: dayOf(from),
      },
    }
  }

  async function note(guidelineId: string, status: CheckStatus, detail: string): Promise<void> {
    await repo.addCheck({ id: randomUUID(), guidelineId, trigger: 'schedule', status, detail: MARK + detail, versionId: null, checkedAt: now().toISOString() })
  }

  async function tell({ guideline: { guidelineId, guidelineName }, question }: Watched, find: NewsFind): Promise<void> {
    await notifier.notify(await people.listAdmins(), {
      guidelineId,
      kind: 'new_version',
      title: `There may be a new edition of ${guidelineName}`,
      body: [
        `${find.edition} (${find.publishedOn}): ${find.summary}`,
        `Found by an AI web search, so please check it. Source: ${find.sourceUrl}`,
        ...(question.address ? [`Official address: ${question.address}`] : []),
        question.webPages
          ? 'If it is right, open the pages in your browser, save them as a PDF (Print, then Save as PDF) and upload it here.'
          : 'If it is right, download the PDF in your browser and upload it here.',
      ].join('\n'),
      link: `/guidelines/${encodeURIComponent(guidelineId)}/versions?upload=1`,
      // Next week's search finds the same edition, perhaps with another source or without the day.
      eventKey: `news:${guidelineId}:${find.publishedOn.slice(0, 7)}`,
    })
  }

  async function report(watched: Watched, find: NewsFind | null): Promise<void> {
    const { guidelineId } = watched.guideline
    if (find === null || !isAfter(find.publishedOn, watched.question.since)) return note(guidelineId, 'unchanged', 'no news of a new edition.')
    await tell(watched, find)
    await note(guidelineId, 'new_version', `there may be a new edition, ${find.edition} (${find.publishedOn}). Source: ${find.sourceUrl}`)
  }

  /** One search for all the guidelines that were made from the same document. */
  async function look(ask: NewsSearch, group: readonly Watched[]): Promise<void> {
    for (const { guideline } of group) tried.set(guideline.guidelineId, now().getTime())
    const oldest = group.reduce((a, b) => (b.question.since < a.question.since ? b : a))
    let find: NewsFind | null
    try {
      find = await ask({ ...oldest.question, today: dayOf(now()) })
    } catch (err) {
      console.error(`[guideline-tracking] The news search for "${oldest.question.title}" failed:`, err instanceof Error ? err.message : err)
      for (const { guideline } of group) await note(guideline.guidelineId, 'failed', 'it did not work this time. It is tried again tomorrow.')
      return
    }
    for (const watched of group) await report(watched, find)
  }

  return {
    async runDue() {
      if (search === null) return
      try {
        const groups = new Map<string, Watched[]>()
        for (const guideline of await repo.listGuidelines()) {
          const watched = await watchedOf(guideline)
          if (watched) groups.set(watched.question.title, [...(groups.get(watched.question.title) ?? []), watched])
        }
        for (const group of groups.values()) {
          await look(search, group).catch((err: unknown) => console.error('[guideline-tracking] A news search was not saved:', err instanceof Error ? err.message : err))
        }
      } catch (err) {
        console.error('[guideline-tracking] The news watch failed:', err instanceof Error ? err.message : err)
      }
    },
  }
}
