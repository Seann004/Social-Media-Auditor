import type { Notifier } from '../notifications/notifier.js'
import type { NotificationRepository } from '../notifications/repository.js'
import type { ChangeCounts, GuidelineVersion, TrackingRepository } from './repository.js'
import { isRewritten, type Likeness } from './sameDocument.js'
import type { FoundNews, Trouble } from './tracker.js'

export interface FollowUp {
  /** Tells the people concerned that a version was saved, and how much changed. Never rejects. */
  newVersion(version: GuidelineVersion): Promise<void>
  /** Reminds the admins to look at a website that the app cannot read. Never rejects. */
  trouble(trouble: Trouble): Promise<void>
  /** Asks the admins to decide on the PDFs that a check found. Once per check. Never rejects. */
  foundPdfs(news: FoundNews): Promise<void>
  /** Finishes the follow-ups that a restart cut off. */
  catchUp(): Promise<void>
}

export interface FollowUpDeps {
  repo: TrackingRepository
  people: Pick<NotificationRepository, 'listAdmins' | 'listAffectedHeads' | 'wasRemindedSince'>
  notifier: Notifier
  now?: () => Date
}

/** A follow-up that is not done by now was cut off. Longer than any takes. */
const CUT_OFF_MS = 30 * 60 * 1000
const REMIND_AFTER_MS = 30 * 24 * 60 * 60 * 1000
const COUNTED: readonly [keyof ChangeCounts, string][] = [['added', 'added'], ['removed', 'removed'], ['modified', 'reworded'], ['moved', 'moved']]

/** "Version 2 (2026 edition) was saved: 467 changes." and, on a line of its own, which kinds. */
function savedText({ versionNo, label, changeCounts }: GuidelineVersion): string {
  const name = `Version ${versionNo}${label ? ` (${label})` : ''} was saved`
  const said = COUNTED.flatMap(([type, word]) => (changeCounts?.[type] ? [`${changeCounts[type]} ${word}`] : []))
  if (changeCounts === null) return `${name}.`
  const total = COUNTED.reduce((sum, [type]) => sum + changeCounts[type], 0)
  return total === 0 ? `${name}. The wording is the same.` : `${name}: ${total} ${total === 1 ? 'change' : 'changes'}.\n${said.join(', ')}.`
}

const SEEMS: Record<Likeness, string> = {
  likely: 'it is likely a new version', older: 'it may be an older edition', part: 'it seems to be a bigger file with the guideline in it',
  unsure: 'it may be a new version or another document', different: 'it seems to be another document',
}

function bestText(best: FoundNews['best'], isOnly: boolean): string {
  const { label, share, flag } = best
  if (flag === null) return `${isOnly ? '' : 'One of them, '}"${label}"${isOnly ? '' : ','} could not be read. Please look at it yourself.`
  return `${isOnly ? 'It' : 'The most alike'} is "${label}": it has ${Math.round((share ?? 0) * 100)}% of the text of a saved version, ${isRewritten(best) ? 'but its name fits a newer edition, so it may be a rewritten version' : `so ${SEEMS[flag]}`}.`
}

const lines = (...parts: string[]): string => parts.filter(Boolean).join('\n')
const pageOf = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}`

export function createFollowUp({ repo, people, notifier, now = () => new Date() }: FollowUpDeps): FollowUp {
  const running = new Set<string>()

  async function nameOf(guidelineId: string): Promise<string | null> {
    return (await repo.getGuideline(guidelineId))?.guidelineName ?? null
  }

  async function follow(version: GuidelineVersion): Promise<void> {
    const { guidelineId } = version
    const versions = await repo.listVersions(guidelineId)
    const before = versions[versions.findIndex((v) => v.id === version.id) + 1]
    const name = await nameOf(guidelineId)
    if (name !== null && before && versions.some((v) => v.id === version.id)) {
      const notice = {
        guidelineId, kind: 'new_version' as const, title: `New version of ${name}`,
        link: `${pageOf(guidelineId)}/compare?${new URLSearchParams({ from: before.id, to: version.id })}`, eventKey: `version:${version.id}`,
      }
      const saved = savedText(version)
      const others = <P extends { userId: string }>(list: P[]) => list.filter((p) => p.userId !== version.createdBy)
      // Someone who is both is told as an admin: the second notice about the same event is left out.
      await notifier.notify(others(await people.listAdmins()), { ...notice, body: saved })
      await notifier.notify(others(await people.listAffectedHeads(guidelineId)), { ...notice, body: lines(saved, 'Your running audits keep the checklist they started with.') })
    }
    await repo.patchVersion(version.id, { followedUpAt: now().toISOString() })
  }

  async function newVersion(version: GuidelineVersion): Promise<void> {
    if (running.has(version.id)) return
    running.add(version.id)
    try {
      await follow(version)
    } catch (err) {
      console.error(`[guideline-tracking] The follow-up of version ${version.id} was not finished:`, err instanceof Error ? err.message : err)
    } finally {
      running.delete(version.id)
    }
  }

  return {
    newVersion,

    async trouble({ guidelineId, url, problem, reason }) {
      try {
        const name = await nameOf(guidelineId)
        if (name === null) return
        if (await people.wasRemindedSince(guidelineId, new Date(now().getTime() - REMIND_AFTER_MS).toISOString())) return
        const blocked = problem === 'refused'
        await notifier.notify(await people.listAdmins(), {
          guidelineId,
          kind: blocked ? 'blocked' : 'check_failed',
          title: blocked ? `Please check ${name} by hand` : `${name} could not be checked`,
          body: lines(reason, `Official address: ${url}`),
          link: `${pageOf(guidelineId)}/versions${blocked ? '?upload=1' : ''}`,
          // The same for two servers that find out at the same time.
          eventKey: `trouble:${guidelineId}:${now().toISOString().slice(0, 10)}`,
        })
      } catch (err) {
        console.error(`[guideline-tracking] The reminder for guideline ${guidelineId} was not sent:`, err instanceof Error ? err.message : err)
      }
    },

    async foundPdfs({ guidelineId, count, best, foundAt }) {
      try {
        const name = await nameOf(guidelineId)
        if (name === null) return
        const isOnly = count === 1
        await notifier.notify(await people.listAdmins(), {
          guidelineId,
          kind: 'possible_version',
          title: isOnly ? `New PDF found for ${name}` : `${count} new PDFs found for ${name}`,
          body: lines(bestText(best, isOnly), `Open its Versions page and choose what to do with ${isOnly ? 'it' : 'each'}.`),
          link: `${pageOf(guidelineId)}/versions`,
          eventKey: `found:${guidelineId}:${foundAt}`,
        })
      } catch (err) {
        console.error(`[guideline-tracking] The notice about the found PDFs of ${guidelineId} was not sent:`, err instanceof Error ? err.message : err)
      }
    },

    async catchUp() {
      for (const version of await repo.listToFollowUp(new Date(now().getTime() - CUT_OFF_MS).toISOString())) await newVersion(version)
      await notifier.sendWaiting()
    },
  }
}
