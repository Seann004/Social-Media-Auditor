/** Tells people about what needs them: under the website's bell, and by email where that is set up. No login name or password is ever in a notice. */
import type { Notifier } from '../notifications/notifier.js'
import type { NotificationRepository } from '../notifications/repository.js'
import type { AppRepository } from './appRepository.js'
import type { TestAccount } from './appTypes.js'
import type { AuditData } from './auditData.js'
import type { EvidenceRun } from './types.js'

/** How far an audit of a whole checklist came. */
export interface AuditOutcome {
  /** The items the AI answered, and how many of these answers are filled in. */
  answered: number
  filled: number
  total: number
  /** Who pressed Stop, so that they aren't told what they know. */
  stoppedBy: string | null
}

export interface EvidenceNotices {
  /** The account can't be used until a person signs it in: one notice for each `at`, to the head auditor of the project holding it. Never throws. */
  tellReconnect(account: TestAccount, why: string, at: string): Promise<void>
  /** An audit of a whole checklist is over, with the status and error it is given: one notice for each audit, to whoever started it and to the head auditor. Never throws. */
  tellAuditFinished(run: Pick<EvidenceRun, 'id' | 'projectId' | 'startedBy' | 'status' | 'error'>, outcome: AuditOutcome): Promise<void>
}

export interface EvidenceNoticesDeps {
  notifier: Pick<Notifier, 'notify'>
  people: Pick<NotificationRepository, 'listPeople'>
  audit: Pick<AuditData, 'getProjectInfo'>
  appRepo: Pick<AppRepository, 'getAppSource'>
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : 'unknown')

/** How the title of an audit's notice ends. */
function endingOf(status: EvidenceRun['status']): string {
  if (status === 'failed') return "couldn't be done"
  return status === 'completed' ? 'is finished' : 'has ended'
}

function whatWasAnswered({ answered, filled, total }: AuditOutcome): string {
  const asked = `The AI answered ${answered} of ${total} ${total === 1 ? 'item' : 'items'}.`
  if (filled === 0) return asked
  return `${asked} ${filled === 1 ? '1 answer is' : `${filled} answers are`} filled in, for an auditor to keep or change.`
}

export function createEvidenceNotices({ notifier, people, audit, appRepo }: EvidenceNoticesDeps): EvidenceNotices {
  async function appNameOf(projectId: string): Promise<string> {
    const app = await appRepo.getAppSource(projectId)
    return app === null ? 'the app' : new URL(app.appUrl).host
  }

  return {
    async tellReconnect(account, why, at) {
      try {
        const project = await audit.getProjectInfo(account.projectId)
        const [head] = project?.headAuditorId ? await people.listPeople([project.headAuditorId]) : []
        if (head === undefined) throw new Error('the project has no head auditor')
        await notifier.notify([head], {
          guidelineId: null,
          kind: 'account_reconnect',
          title: `${account.label} needs reconnecting`,
          body: `SafetyAudit can't sign this test account in to ${await appNameOf(account.projectId)} by itself. ${why} Open the project and press Reconnect beside the account.`,
          link: `/projects/${account.projectId}`,
          eventKey: `account_reconnect:${account.id}:${at}`,
        })
      } catch (err) {
        console.error('[evidence] Nobody was told that a test account needs reconnecting:', { accountId: account.id, error: reasonOf(err) })
      }
    },

    async tellAuditFinished(run, outcome) {
      try {
        const project = await audit.getProjectInfo(run.projectId)
        if (project === null) throw new Error('the project is gone')
        const toTell = [run.startedBy, project.headAuditorId].filter((id): id is string => id !== null && id !== outcome.stoppedBy)
        if (toTell.length === 0) return
        await notifier.notify(await people.listPeople([...new Set(toTell)]), {
          guidelineId: null,
          kind: 'audit_finished',
          title: `The AI audit of ${project.title} ${endingOf(run.status)}`,
          body: [run.status === 'failed' ? null : whatWasAnswered(outcome), run.error].filter((text) => text !== null).join(' '),
          link: `/projects/${run.projectId}`,
          eventKey: `audit_finished:${run.id}`,
        })
      } catch (err) {
        console.error('[evidence] Nobody was told that an audit has ended:', { runId: run.id, error: reasonOf(err) })
      }
    },
  }
}
