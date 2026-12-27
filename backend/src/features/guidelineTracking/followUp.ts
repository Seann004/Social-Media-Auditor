import type { Notifier } from '../notifications/notifier.js'
import type { NotificationRepository } from '../notifications/repository.js'
import type { ChecklistVersions } from './checklistVersions.js'
import type { ChangeCounts, GuidelineVersion, TrackingRepository } from './repository.js'
import type { JudgedComparison, Review } from './review.js'
import type { PossibleVersion, Trouble } from './tracker.js'

export interface FollowUp {
  /** Works out what a new version means for the checklist, then tells the people concerned. Never rejects. */
  newVersion(version: GuidelineVersion): Promise<void>
  /** Reminds the admins to look at a website that the app cannot read. Never rejects. */
  trouble(trouble: Trouble): Promise<void>
  /** Asks the admins whether a PDF found on the website is the next edition. Once per PDF. Never rejects. */
  possibleVersion(possible: PossibleVersion): Promise<void>
  /** Finishes the follow-ups that a restart cut off. */
  catchUp(): Promise<void>
}

export interface FollowUpDeps {
  repo: TrackingRepository
  review: Pick<Review, 'compare' | 'explainAll' | 'suggest'>
  people: Pick<NotificationRepository, 'listAdmins' | 'listAffectedHeads' | 'wasRemindedSince'>
  notifier: Notifier
  /** When given, unsaved checklist changes are saved as their own version before a new PDF's suggestions arrive. */
  versions?: Pick<ChecklistVersions, 'freezeBeforeNewPdf'>
  now?: () => Date
}

/** A follow-up that is not done by now was cut off. Longer than any takes. */
const CUT_OFF_MS = 30 * 60 * 1000
const REMIND_AFTER_MS = 30 * 24 * 60 * 60 * 1000
const COUNTED: readonly [keyof ChangeCounts, string][] = [['added', 'added'], ['removed', 'removed'], ['modified', 'reworded'], ['moved', 'moved']]

function countsText(counts: ChangeCounts | null): string {
  const said = COUNTED.flatMap(([type, word]) => (counts?.[type] ? [`${counts[type]} ${word}`] : []))
  return said.length > 0 ? `${said.join(', ')}.` : 'The wording is the same.'
}

function meaningText(changes: JudgedComparison['changes']): string {
  const count = (direction: string) => changes.filter((c) => c.meaning?.direction === direction).length
  const [stricter, looser] = [count('stricter'), count('looser')]
  const make = (n: number) => (n === 1 ? '1 change makes' : `${n} changes make`)
  if (stricter > 0) return `${make(stricter)} it stricter${looser > 0 ? `, ${looser} looser` : ''}.`
  return looser > 0 ? `${make(looser)} it looser.` : ''
}

const unjudgedText = (count: number): string =>
  count === 0 ? '' : `${count === 1 ? '1 change' : `${count} changes`} could not be judged yet. Read ${count === 1 ? 'it' : 'them'} in the comparison.`

const lines = (...parts: string[]): string => parts.filter(Boolean).join('\n')
const pageOf = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}`

export function createFollowUp({ repo, review, people, notifier, versions, now = () => new Date() }: FollowUpDeps): FollowUp {
  const running = new Set<string>()

  async function nameOf(guidelineId: string): Promise<string | null> {
    return (await repo.getGuideline(guidelineId))?.guidelineName ?? null
  }

  /** The notice is sent also when this part fails: the news itself matters most. */
  async function prepare(version: GuidelineVersion, before: GuidelineVersion): Promise<{ meaning: string; updates: number; unjudged: number }> {
    try {
      await review.explainAll(version.guidelineId, before.id, version.id)
      const { suggestions } = await review.suggest(version.guidelineId, before.id, version.id)
      const { changes, unjudged } = await review.compare(version.guidelineId, before.id, version.id)
      return { meaning: meaningText(changes), updates: suggestions.length, unjudged }
    } catch (err) {
      console.error('[guideline-tracking] The checklist updates were not prepared:', err instanceof Error ? err.message : err)
      return { meaning: '', updates: 0, unjudged: version.changeCounts === null ? 0 : COUNTED.reduce((n, [type]) => n + (type === 'moved' ? 0 : version.changeCounts?.[type] ?? 0), 0) }
    }
  }

  /** Keeps the admins' unsaved edits apart from what the new PDF brings. The rest goes on when this fails. */
  async function freeze(guidelineId: string): Promise<void> {
    try {
      await versions?.freezeBeforeNewPdf(guidelineId)
    } catch (err) {
      console.error(`[guideline-tracking] The unsaved checklist changes of guideline ${guidelineId} were not saved first:`, err instanceof Error ? err.message : err)
    }
  }

  async function follow(version: GuidelineVersion): Promise<void> {
    const { guidelineId } = version
    await freeze(guidelineId)
    const versions = await repo.listVersions(guidelineId)
    const before = versions[versions.findIndex((v) => v.id === version.id) + 1]
    const name = await nameOf(guidelineId)
    if (name !== null && before && versions.some((v) => v.id === version.id)) {
      const { meaning, updates, unjudged } = await prepare(version, before)
      const notice = {
        guidelineId, kind: 'new_version' as const, title: `New version of ${name}`,
        link: `${pageOf(guidelineId)}/compare?${new URLSearchParams({ from: before.id, to: version.id })}`, eventKey: `version:${version.id}`,
      }
      const facts = lines(countsText(version.changeCounts), meaning)
      const others = <P extends { userId: string }>(list: P[]) => list.filter((p) => p.userId !== version.createdBy)
      const updatesText = updates === 0 ? '' : `${updates} checklist ${updates === 1 ? 'update waits' : 'updates wait'} for your decision.`
      // Someone who is both is told as an admin: the second notice about the same event is left out.
      await notifier.notify(others(await people.listAdmins()), { ...notice, body: lines(facts, updatesText, unjudgedText(unjudged)) })
      await notifier.notify(others(await people.listAffectedHeads(guidelineId)), { ...notice, body: lines(facts, 'Your running audits keep the checklist they started with.') })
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

    async possibleVersion({ guidelineId, url, label, share }) {
      try {
        const name = await nameOf(guidelineId)
        if (name === null) return
        await notifier.notify(await people.listAdmins(), {
          guidelineId,
          kind: 'possible_version',
          title: `Possible new version of ${name}`,
          body: lines(
            `A check found "${label}". It keeps ${Math.round(share * 100)}% of the current version's text, so it may be the next edition, or another document.`,
            'On the Websites page, choose Accept to follow it, or Not this one.',
            `Address: ${url}`,
          ),
          link: '/guidelines/websites',
          eventKey: `possible:${guidelineId}:${url}`,
        })
      } catch (err) {
        console.error(`[guideline-tracking] The notice of a possible new version of ${guidelineId} was not sent:`, err instanceof Error ? err.message : err)
      }
    },

    async catchUp() {
      for (const version of await repo.listToFollowUp(new Date(now().getTime() - CUT_OFF_MS).toISOString())) await newVersion(version)
      await notifier.sendWaiting()
    },
  }
}
